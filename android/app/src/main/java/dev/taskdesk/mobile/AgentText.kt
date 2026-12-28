package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** The agent's text as the push stream brings it (server/mobilestream.ts `event: delta` and `delta-end`), put together
 *  piece by piece. Offsets are UTF-16 units, as the server counts them (a Kotlin String's length is in the same
 *  units). The iPhone's `DeltaMerge`; pure rules, tested in AgentTextTest. */
class DeltaMerge {
    var text = ""
        private set
    /** The text's length in UTF-16 units: where the next piece goes. */
    var units = 0
        private set
    /** The text is done (`delta-end`): it stays on screen until the chat's load shows the message. */
    var ended = false
        private set

    /** A piece at `at`: 0 starts a new text (also after a reconnect, which sends the whole text again); at the end of
     *  the text so far it is added. Any other place (a piece was missed) changes nothing: false. */
    fun apply(at: Int, piece: String): Boolean {
        if (at == 0) {
            text = piece
            units = piece.length
            ended = false
            return true
        }
        if (at != units || ended) return false
        text += piece
        units += piece.length
        return true
    }

    fun end() {
        if (text.isNotEmpty()) ended = true
    }

    /** The finished paragraphs and the one still being written. */
    data class Parts(val done: String, val tail: String)

    companion object {
        /** The finished paragraphs (shown as Markdown) and the part still being written (plain text, no parse on every
         *  update). Never splits inside a code block. */
        fun split(text: String): Parts {
            var inFence = false
            var cut = -1
            var lastBlank = false
            var i = 0
            while (i < text.length) {
                val nl = text.indexOf('\n', i)
                val end = if (nl < 0) text.length else nl
                val line = text.substring(i, end)
                val blank = line.all { it == ' ' || it == '\t' || it == '\r' }
                if (line.trimStart(' ').startsWith("```")) inFence = !inFence
                // A blank line after text, outside a code block: the paragraph before it is done.
                if (blank && !lastBlank && !inFence && i > 0) cut = i
                lastBlank = blank
                if (end == text.length) break
                i = end + 1
            }
            if (cut < 0) return Parts("", text)
            return Parts(text.substring(0, cut).trim(), text.substring(cut).trim())
        }

        /** The chat already shows this text as a message (its newest message of the agent starts with it). */
        fun shown(text: String, events: List<ChatEvent>): Boolean {
            val said = text.trim()
            if (said.isEmpty()) return false
            val last = events.lastOrNull { it.kind == "assistant" }?.text ?: return false
            return last.trim().startsWith(said)
        }
    }
}

/**
 * One task's text on its way, the iPhone's `AgentText`: the open chat's [StreamingBubble] collects only [shown], so an
 * update recomposes the bubble, not the chat. Updates show at most [FRAME_MS] apart (~30 a second), [SLOW_FRAME_MS]
 * (~10 a second) while the person types in that chat ([slow], the reply box has the focus): each key needs the main
 * thread free. The text goes when the chat's load shows the message ([settle]), or [ENDED_WAIT_MS] after its end when
 * no load does. (The iPhone also keeps it while a changed load waits for a pause in the typing, `holding`; the Android
 * chat shows every load at once, so its load's `settle` comes in time.) The stream calls in from its own thread: every
 * box is guarded by one lock, and [shown] is set on the main thread (the frames' timer) or by the main thread's own
 * calls (`settle`, `resetAll`, `demo`).
 */
class AgentText private constructor() {
    private val _shown = MutableStateFlow("")
    /** What the bubble shows. */
    val shown: StateFlow<String> = _shown.asStateFlow()
    private val _active = MutableStateFlow(false)
    /** A text is on its way ([shown] is not empty): the chat collects only this (it changes when a text starts and
     *  when it goes), so it adds the bubble's row without recomposing with every piece. */
    val active: StateFlow<Boolean> = _active.asStateFlow()
    private var merge = DeltaMerge()
    private var endedAt: Long? = null
    private var flushing = false
    private var flushedAt = 0L
    private var gen = 0
    private var pinned = false
    /** The open chat checks whether its events show the text already (an end that came after the load with the
     *  message). Called without the lock held. */
    @Volatile var onEnd: (() -> Unit)? = null
    /** The person types in this chat: fewer updates, the text is the same. */
    @Volatile var slow = false

    /** After a load of the chat: the text goes once the chat shows its message (the same moment the message comes, so
     *  it takes the bubble's place without a flash), or once a load that started after the end came in. */
    fun settle(events: List<ChatEvent>, loadStarted: Long = 0L) = synchronized(lock) {
        val at = endedAt ?: return@synchronized
        if (!merge.ended) return@synchronized
        if (DeltaMerge.shown(merge.text, events) || loadStarted > at) clear()
    }

    private fun clear() {
        gen++
        merge = DeltaMerge()
        endedAt = null
        _shown.value = ""
        _active.value = false
    }

    private fun flushSoon() {
        if (flushing) return
        flushing = true
        val wait = maxOf(0L, flushedAt + (if (slow) SLOW_FRAME_MS else FRAME_MS) - now())
        scope.launch {
            if (wait > 0) delay(wait)
            synchronized(lock) {
                flushing = false
                flushedAt = now()
                _shown.value = merge.text
                _active.value = merge.text.isNotEmpty()
            }
        }
    }

    companion object {
        const val FRAME_MS = 33L
        const val SLOW_FRAME_MS = 100L
        const val ENDED_WAIT_MS = 8_000L

        private val lock = Any()
        private val boxes = HashMap<String, AgentText>()
        /** The timers (frames, the wait after an end) on the main thread, like the iPhone's main actor: what collects
         *  [shown] resumes there, never on the stream's thread. Plain JVM tests have no main thread: Default. */
        private val scope = CoroutineScope(SupervisorJob() + mainOrDefault())

        private fun mainOrDefault(): kotlinx.coroutines.CoroutineDispatcher = try {
            Dispatchers.Main.also { it.isDispatchNeeded(kotlin.coroutines.EmptyCoroutineContext) }
        } catch (_: Throwable) {
            Dispatchers.Default
        }
        /** The clock; tests may set their own. */
        @Volatile internal var now: () -> Long = { System.currentTimeMillis() }

        fun of(taskId: String): AgentText = synchronized(lock) { boxes.getOrPut(taskId) { AgentText() } }

        fun apply(taskId: String, at: Int, piece: String) = synchronized(lock) {
            val b = boxes.getOrPut(taskId) { AgentText() }
            // A new text: the wait of an earlier end no longer counts.
            if (at == 0) { b.endedAt = null; b.gen++ }
            if (b.merge.apply(at, piece)) b.flushSoon()
        }

        fun end(taskId: String) {
            val b = synchronized(lock) {
                val b = boxes[taskId] ?: return
                if (b.merge.text.isEmpty() || b.pinned) return
                b.merge.end()
                b.endedAt = now()
                b.flushSoon()
                val g = b.gen
                scope.launch {
                    delay(ENDED_WAIT_MS)
                    synchronized(lock) { if (b.gen == g && b.merge.ended) b.clear() }
                }
                b
            }
            b.onEnd?.invoke()
        }

        /** The stream (re)connected: what it brought before may be old. A text still on its way comes again from 0. */
        fun staleAll() {
            val ids = synchronized(lock) { boxes.keys.toList() }
            ids.forEach { end(it) }
        }

        /** Another pairing (another server or person): no text of the old one stays. */
        fun resetAll() = synchronized(lock) { boxes.values.forEach { it.clear() } }

        /** `--es demoStreaming "<text>"` (CI screenshots, scripts/android-shots.sh): that text on its way in the opened
         *  chat; it stays (no end, also when the stream connects). The iPhone's `-demoStreaming`. */
        fun demo(taskId: String, text: String) = synchronized(lock) {
            val b = boxes.getOrPut(taskId) { AgentText() }
            b.pinned = true
            b.merge.apply(0, text)
            b._shown.value = text
            b._active.value = text.isNotEmpty()
        }
    }
}
