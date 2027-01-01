package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ListDelta
import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.api.json
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import okhttp3.Call
import okio.BufferedSource
import java.io.EOFException
import java.io.IOException

/** One Server-Sent Events parser (the push stream, server/mobilestream.ts), the iPhone's `SSEParser`. Fed line by line
 *  (without the newline); an empty line ends an event. Comments (`: hb`, the heartbeat) and other fields (`retry:`,
 *  `id:`) give nothing. Pure, tested in LiveStreamTest. */
class SSEParser {
    data class Event(val event: String, val data: String)

    private var event = ""
    private val data = ArrayList<String>()

    fun line(raw: String): Event? {
        val l = raw.removeSuffix("\r")
        if (l.isEmpty()) {
            if (event.isEmpty() && data.isEmpty()) return null
            val out = Event(event.ifEmpty { "message" }, data.joinToString("\n"))
            event = ""; data.clear()
            return out
        }
        if (l.startsWith(":")) return null
        val i = l.indexOf(':')
        val field = if (i < 0) l else l.substring(0, i)
        val value = if (i < 0) "" else l.substring(i + 1).removePrefix(" ")
        when (field) {
            "event" -> event = value
            "data" -> data.add(value)
        }
        return null
    }
}

/** The change of the list inline in the stream's `tasks` event (`?list=<ETag>`, mobilestream.ts listEvent): the tasks
 *  that changed and the ids that left since the list `from` names; `etag` names the list after it. iPhone `ListChange`. */
@Serializable
data class ListChange(val etag: String, val from: String, val changed: List<TaskItem> = emptyList(), val gone: List<String> = emptyList()) {
    val delta: ListDelta get() = ListDelta(changed, gone)

    companion object {
        /** The event's data; null for the plain signal (`{}`) or data it cannot read (the app then loads the list). */
        fun parse(data: String): ListChange? =
            if (!data.startsWith("{\"etag\"")) null else runCatching { json.decodeFromString(serializer(), data) }.getOrNull()

        /** Two ETags name the same list (a weak and a strong form of one tag count as the same). */
        fun same(a: String, b: String): Boolean = a.removePrefix("W/") == b.removePrefix("W/")
    }
}

/** One event of the push stream, its data already read (off the main thread). null from `parse`: an event this app does
 *  not know (a newer server's), or data it cannot read. iPhone `StreamEvent`. */
sealed class StreamEvent {
    data class Hello(val heartbeatMs: Long?) : StreamEvent()
    /** The list changed; with the change itself when the stream knows the list the app has (`?list=`). */
    data class Tasks(val change: ListChange?) : StreamEvent()
    data class Task(val id: String) : StreamEvent()
    /** The open chat's agent text (`?task=`): `text` goes at UTF-16 offset `at` (0 starts a new text). */
    data class Delta(val id: String, val at: Int, val text: String) : StreamEvent()
    /** That text is done (it is a message now, or the turn ended). */
    data class DeltaEnd(val id: String) : StreamEvent()
    object Replaced : StreamEvent()
    /** The service stops in a moment: an update installs (`update`) or it restarts (RestartNotice). */
    data class Restart(val update: Boolean) : StreamEvent()

    companion object {
        fun parse(ev: SSEParser.Event): StreamEvent? = when (ev.event) {
            "hello" -> Hello(obj(ev.data)?.get("hb")?.jsonPrimitive?.longOrNull?.takeIf { it > 0 })
            "tasks" -> Tasks(ListChange.parse(ev.data))
            "task" -> taskId(ev.data)?.let { Task(it) }
            "delta" -> delta(ev.data)
            "delta-end" -> taskId(ev.data)?.let { DeltaEnd(it) }
            "replaced" -> Replaced
            "restart" -> Restart(obj(ev.data)?.get("update")?.jsonPrimitive?.booleanOrNull == true)
            else -> null // newer kinds are for a newer app
        }

        /** The task id of an `event: task` or `delta-end` (`{"id":"…"}`). */
        fun taskId(data: String): String? = runCatching { obj(data)?.get("id")?.jsonPrimitive?.takeIf { it.isString }?.contentOrNull }.getOrNull()

        /** An `event: delta` (`{"id":…,"at":n,"text":…}`); null without an id, a text or an offset of 0 or more. */
        fun delta(data: String): Delta? = runCatching {
            val o = obj(data) ?: return null
            val id = o["id"]?.jsonPrimitive?.takeIf { it.isString }?.contentOrNull ?: return null
            val at = o["at"]?.jsonPrimitive?.takeIf { !it.isString }?.intOrNull?.takeIf { it >= 0 } ?: return null
            val text = o["text"]?.jsonPrimitive?.takeIf { it.isString }?.contentOrNull ?: return null
            Delta(id, at, text)
        }.getOrNull()

        private fun obj(data: String): JsonObject? = runCatching { json.parseToJsonElement(data).jsonObject }.getOrNull()
    }
}

/** The agent text's pieces from the stream, joined while they wait to be applied ([LiveStream]: at most once per
 *  [LiveStream.DELTA_FRAME_MS] per task, not once per piece). A piece that goes on where the waiting one of its task
 *  ends joins it; one at 0 (a new text, or the whole text again after a reconnect) replaces it; any other sends the
 *  waiting one out first. Applying what comes out, in order, gives [DeltaMerge] the same text as applying every piece.
 *  The iPhone's `DeltaQueue`; pure, tested in LiveStreamTest. */
class DeltaQueue {
    /** `units`: `text`'s length in UTF-16 units (the server's offsets). */
    data class Piece(val id: String, val at: Int, val text: String, val units: Int = text.length)

    private val _waiting = ArrayList<Piece>()
    val waiting: List<Piece> get() = _waiting.toList()

    /** Adds a piece. Returns the pieces to apply now, before the rest waits (a waiting piece this one cannot join). */
    fun add(id: String, at: Int, text: String): List<Piece> {
        val piece = Piece(id, at, text)
        val i = _waiting.indexOfFirst { it.id == id }
        if (i < 0) {
            _waiting.add(piece)
            return emptyList()
        }
        val w = _waiting[i]
        if (at == 0) {
            _waiting[i] = piece
            return emptyList()
        }
        if (at == w.at + w.units) {
            _waiting[i] = w.copy(text = w.text + text, units = w.units + piece.units)
            return emptyList()
        }
        _waiting[i] = piece
        return listOf(w)
    }

    /** Everything waiting, in order (the queue is empty after). */
    fun take(): List<Piece> {
        val out = _waiting.toList()
        _waiting.clear()
        return out
    }
}

/**
 * The push stream (GET /api/stream on the phone listener, server/mobilestream.ts), the Android client of the iPhone's
 * `LiveStream`: the server says when the list or a chat changed, and the app loads it then (with its ETags) instead of
 * polling every few seconds. While it is connected the polls only run as a fallback (`Store`: the list with the to-dos,
 * issues and Bots every [LIST_FALLBACK_MS], the open chat every [CHAT_FALLBACK_MS]); while it is down they run as before.
 * It goes through the same connection as every request (the bearer token, the Dreamshift network's node and secret,
 * `Api.streamCall`), with an idle wait of its own ([idleWait]) and not counted as a request on its way (the node still
 * stops in the background: the stream stops with the app, `Store.stop`). `tasks` brings the list's change inline
 * (`?list=` names the list the app has, `listEtag`), `task` makes the open chat load at once (`onTask`; null on `hello`:
 * it may have missed changes while it was down). Pauses (the polls run meanwhile): an older server without the route
 * (404) or a token it refuses (401) for an hour, `replaced` (a newer stream of the same person took its place) for 5
 * minutes; coming back to the front ends a pause. The open chat's task goes along as `?task=` ([watch]): the server
 * then sends that chat's agent text as it writes it (`delta`, `delta-end`, into [AgentText], joined in a [DeltaQueue]
 * and applied at most every [DELTA_FRAME_MS] per task; any other event sends the waiting pieces first). Another chat
 * opening starts a new stream for it.
 */
class LiveStream(
    private val scope: CoroutineScope,
    /** Opens the stream's request (`Api.streamCall`); swappable in tests. */
    private val open: suspend (Pairing, String, Long) -> Call = { p, path, idle -> dev.taskdesk.mobile.api.Api(p).streamCall(path, idle) },
) {
    /** Connected now (the server's `hello` came, the stream did not break since). */
    @Volatile var connected = false
        private set
    /** The task list changed (with the change when the server sent it inline), or the stream connected (null: a change
     *  may have been missed while it was down). Called on the stream's thread. */
    @Volatile var onList: (ListChange?) -> Unit = {}
    /** A task's chat changed (its id), or the stream connected (null: every open chat loads). On the stream's thread. */
    @Volatile var onTask: (String?) -> Unit = {}
    /** The ETag of the list the app has: it goes along as `?list=`, so `tasks` events carry what changed since. */
    @Volatile var listEtag: () -> String? = { null }

    private val lock = Any()
    private var job: Job? = null
    @Volatile private var call: Call? = null
    /** Counts up with every start: a stopped stream's loop that ends later changes nothing of the new one's. */
    @Volatile private var gen = 0
    /** No stream for this pairing until then (ms; the polls run as before). */
    private var paused: Pair<Pairing, Long>? = null
    /** The server's heartbeat (its `hello`), for the next connection's idle wait. */
    @Volatile private var heartbeatMs = 20_000L
    /** The open chat (`?task=`): its agent's text comes on this stream. */
    @Volatile var watching: String? = null
        private set

    /** The agent text's pieces not applied yet, whether a flush is on its way, and when the last one went (guarded by
     *  [deltaLock]; the pieces go into AgentText under it, so a flush and the stream's thread never swap their order). */
    private val deltaLock = Any()
    private var deltas = DeltaQueue()
    private var flushing = false
    private var flushedAt = 0L

    /** Starts the stream for this pairing (nothing when it already runs, for the demo, or while paused). `front`: the
     *  app just came to the front, which ends a pause. */
    fun start(p: Pairing?, front: Boolean = false, now: Long = System.currentTimeMillis()) = synchronized(lock) {
        if (job != null || p == null || p.isDemo) return@synchronized
        paused?.let { (pp, until) -> if (front || pp != p || now >= until) paused = null else return@synchronized }
        val g = ++gen
        job = scope.launch(Dispatchers.IO) { run(p, g) }
    }

    fun stop() = synchronized(lock) {
        gen++
        job?.cancel()
        job = null
        call?.cancel()
        call = null
        connected = false
        // Pieces of the old stream: a new one starts its texts from 0 again.
        synchronized(deltaLock) { deltas = DeltaQueue() }
    }

    /** A chat opened: a running stream starts again for it (a stopped or paused one takes it along when it starts).
     *  The same chat again, or going back to the list, changes nothing (no new connection for that). */
    fun watch(taskId: String, p: Pairing?) {
        val running = synchronized(lock) {
            if (taskId == watching) return
            watching = taskId
            job != null
        }
        if (running) restart(p)
    }

    /** A new network (MeshNode.changed) or another server: the old connection may be dead; a new one at once. */
    fun restart(p: Pairing?) {
        stop()
        start(p)
    }

    private suspend fun run(p: Pairing, g: Int) {
        var tries = 0
        while (scope.isActive && g == gen) {
            val began = System.currentTimeMillis()
            val end = once(p, g)
            if (g != gen) return
            connected = false
            val next = after(end, tries, System.currentTimeMillis() - began)
            if (next.pauseMs != null) {
                synchronized(lock) {
                    if (g != gen) return
                    paused = p to System.currentTimeMillis() + next.pauseMs
                    job = null
                }
                return
            }
            tries = next.tries
            delay(next.waitMs)
        }
    }

    enum class End { UNSUPPORTED, REFUSED, REPLACED, SAID, FAILED }

    private suspend fun once(p: Pairing, g: Int): End {
        var said = false
        try {
            val c = open(p, path(watching, listEtag()), idleWait(heartbeatMs))
            synchronized(lock) { if (g != gen) { c.cancel(); return End.FAILED }; call = c }
            c.execute().use { res ->
                RestartNotice.noteHeader(res.header(RestartNotice.HEADER))
                when {
                    // COMPAT-UNTIL 2027-07-12: older servers without the stream route (404 pause; iPhone LiveStream.swift too)
                    res.code == 404 -> return End.UNSUPPORTED
                    res.code == 401 -> return End.REFUSED
                    res.code == 502 && p.mesh != null && res.header(dev.taskdesk.mobile.api.Api.NET_ERROR_HEADER) == "removed" -> {
                        MeshNode.notifyRemoved(p.mesh)
                        return End.REFUSED
                    }
                    res.code != 200 -> { ErrorLog.add("GET /api/stream: ${res.code}"); return End.FAILED } // i18n-ignore: log line
                }
                val src = res.body?.source() ?: return End.FAILED
                when (read(src) { ev -> if (g != gen) false else { if (ev is StreamEvent.Hello) said = true; take(ev); true } }) {
                    ReadEnd.REPLACED -> return End.REPLACED
                    ReadEnd.STALE -> return End.FAILED
                    ReadEnd.ENDED -> {}
                }
            }
        } catch (e: MeshNode.StartException) {
            if (e.removed) p.mesh?.let { MeshNode.notifyRemoved(it) }
            if (e.left || e.removed) return End.REFUSED
        } catch (e: IOException) {
            // Not the message: it can name the host. A stop (its call cancelled) is no failure worth a line.
            if (g == gen && !said) ErrorLog.add("GET /api/stream: no answer (${e.javaClass.simpleName})") // i18n-ignore: log line
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            // Never the app's end: the polls go on as before.
            if (g == gen) ErrorLog.add("GET /api/stream failed", e) // i18n-ignore: log line
        } finally {
            synchronized(lock) { if (g == gen) call = null }
        }
        return if (said) End.SAID else End.FAILED
    }

    private enum class ReadEnd { ENDED, REPLACED, STALE }

    /** Reads the stream line by line and parses it (on the stream's thread, never the main one). `take` gets each event
     *  the app knows; false: this stream is no longer the current one. Throws when the connection breaks (or waited
     *  longer than its idle wait for a byte); returns at its end, on `replaced`, a stale stream, or a line over 64 KB. */
    private fun read(src: BufferedSource, take: (StreamEvent) -> Boolean): ReadEnd {
        val parser = SSEParser()
        while (true) {
            val line = try { src.readUtf8LineStrict(MAX_LINE) } catch (_: EOFException) { return ReadEnd.ENDED }
            val ev = parser.line(line)?.let { StreamEvent.parse(it) } ?: continue
            if (!take(ev)) return ReadEnd.STALE
            if (ev is StreamEvent.Replaced) return ReadEnd.REPLACED
        }
    }

    private fun take(ev: StreamEvent) {
        if (ev is StreamEvent.Delta) {
            queue(ev.id, ev.at, ev.text)
            return
        }
        // Everything else comes after the text before it (an end after its last piece).
        flushDeltas()
        when (ev) {
            is StreamEvent.Hello -> {
                connected = true
                ev.heartbeatMs?.let { heartbeatMs = it }
                onList(null)
                AgentText.staleAll()
                onTask(null)
            }
            is StreamEvent.Tasks -> onList(ev.change)
            is StreamEvent.Task -> onTask(ev.id)
            is StreamEvent.DeltaEnd -> AgentText.end(ev.id)
            is StreamEvent.Restart -> RestartNotice.noteHeader(if (ev.update) "update" else "restart")
            StreamEvent.Replaced, is StreamEvent.Delta -> {}
        }
    }

    /** A piece of agent text: it waits (joined with the next ones) and goes into AgentText at most every
     *  [DELTA_FRAME_MS]. */
    private fun queue(id: String, at: Int, text: String) {
        val wait = synchronized(deltaLock) {
            for (piece in deltas.add(id, at, text)) AgentText.apply(piece.id, piece.at, piece.text)
            if (flushing) return
            flushing = true
            maxOf(0L, flushedAt + DELTA_FRAME_MS - System.currentTimeMillis())
        }
        val g = gen
        scope.launch {
            if (wait > 0) delay(wait)
            synchronized(deltaLock) { flushing = false }
            if (g == gen) flushDeltas()
        }
    }

    private fun flushDeltas() = synchronized(deltaLock) {
        val pieces = deltas.take()
        if (pieces.isEmpty()) return@synchronized
        flushedAt = System.currentTimeMillis()
        for (piece in pieces) AgentText.apply(piece.id, piece.at, piece.text)
    }

    /** What the loop does after a connection ended: a pause (ms), or the wait before the next try and the tries count. */
    data class Next(val pauseMs: Long?, val waitMs: Long, val tries: Int)

    companion object {
        /** Waits before the next try after a break: 1, 2, 5, then every 10 s. */
        val BACKOFF_MS = longArrayOf(1_000, 2_000, 5_000, 10_000)
        /** A stream that lived this long starts its waits from 1 s again after it broke (a shorter one keeps backing off). */
        const val LIVED_LONG_MS = 30_000L
        const val PAUSE_UNSUPPORTED_MS = 3_600_000L
        const val PAUSE_REPLACED_MS = 300_000L
        /** While the stream is connected the poll loads the list (with the to-dos, issues and Bots) only this often
         *  (iPhone `Store.listFallback`)... */
        const val LIST_FALLBACK_MS = 30_000L
        /** ...and the open chat only this often (iPhone `ChatModel.chatFallback`). */
        const val CHAT_FALLBACK_MS = 15_000L
        /** The longest line the stream takes (the server keeps its events well below it, MAX_INLINE). */
        const val MAX_LINE = 64L * 1024

        /** The longest quiet on the stream before it counts as dead: 2.5 heartbeats, at least 45 s. */
        fun idleWait(heartbeatMs: Long): Long = maxOf(45_000L, heartbeatMs * 5 / 2)

        /** The agent text goes into AgentText at most this often per task (pieces in between are joined). */
        const val DELTA_FRAME_MS = 16L

        /** The stream's address: the open chat (`?task=`) and the ETag of the list the app has (`?list=`). Everything
         *  but letters and digits percent-encoded, as on the iPhone. */
        fun path(watching: String?, list: String?): String {
            val q = listOfNotNull(watching?.let { "task=" + encode(it) }, list?.takeIf { it.isNotEmpty() }?.let { "list=" + encode(it) })
            return if (q.isEmpty()) "/api/stream" else "/api/stream?" + q.joinToString("&")
        }

        private fun encode(s: String): String = buildString {
            for (b in s.toByteArray(Charsets.UTF_8)) {
                val c = b.toInt() and 0xff
                if (c in 'a'.code..'z'.code || c in 'A'.code..'Z'.code || c in '0'.code..'9'.code) append(c.toChar())
                else append('%').append("0123456789ABCDEF"[c shr 4]).append("0123456789ABCDEF"[c and 15])
            }
        }

        /** After a connection ended (pure, tested): 404 and 401 pause for an hour, `replaced` for 5 minutes; else the
         *  next try after the backoff, from 1 s again when the stream that broke lived [LIVED_LONG_MS]. */
        fun after(end: End, tries: Int, livedMs: Long): Next = when (end) {
            End.UNSUPPORTED, End.REFUSED -> Next(PAUSE_UNSUPPORTED_MS, 0, tries)
            End.REPLACED -> Next(PAUSE_REPLACED_MS, 0, tries)
            End.SAID, End.FAILED -> {
                val t = if (end == End.SAID && livedMs >= LIVED_LONG_MS) 0 else tries
                Next(null, BACKOFF_MS[minOf(t, BACKOFF_MS.size - 1)], t + 1)
            }
        }

        /** What the 4-second poll loads now (pure, tested): without the stream everything as before; while it is
         *  connected the list (with the to-dos, issues and Bots) only every [LIST_FALLBACK_MS] and the open chat every
         *  [CHAT_FALLBACK_MS] since they last loaded, as the stream says when they change. */
        fun pollPlan(connected: Boolean, now: Long, listAt: Long, chatAt: Long): Pair<Boolean, Boolean> =
            if (!connected) true to true
            else (now - listAt >= LIST_FALLBACK_MS) to (now - chatAt >= CHAT_FALLBACK_MS)

        /** Whether a change of the stream goes onto the list the app has: only onto exactly the list it starts from, and
         *  not while a list load is on its way (its answer would put another list next to it). iPhone `takesChange`. */
        fun takesChange(c: ListChange, etag: String?, loading: Boolean): Boolean =
            !loading && etag != null && ListChange.same(c.from, etag)
    }
}
