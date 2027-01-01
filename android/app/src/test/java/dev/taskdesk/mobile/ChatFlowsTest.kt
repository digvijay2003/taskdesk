package dev.taskdesk.mobile

import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.ViewModelProvider
import dev.taskdesk.mobile.api.ChatEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The app's real screen (MainActivity in the demo) and how much of it a change redraws (ChatPerf's counts, written by
 * a SideEffect of the root, the task list and the chat): every screen collects its own flows, so a live event in the
 * open chat recomposes the chat only, a change of another chat in the list the list only, a piece of the agent's text
 * on its way its bubble only, and typing neither
 * (.claude/rules/mobile-smooth.md, "Android").
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatFlowsTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val store: Store get() = ViewModelProvider(compose.activity)[Store::class.java]

    /** The demo with its first chat (or the one `pick` chooses) open and loaded, and a chat of the list that is not
     *  one of its tabs. */
    private fun openDemoChat(pick: (List<dev.taskdesk.mobile.api.TaskItem>) -> dev.taskdesk.mobile.api.TaskItem? = { all -> all.firstOrNull { it.status != "archived" } }): Pair<String, String> {
        compose.mainClock.autoAdvance = false
        compose.runOnUiThread { store.tryDemo() }
        // The demo's list loads off the main thread: until it is there and nothing more is on its way.
        waitFor { store.tasks.value.count { it.status != "archived" } >= 2 }
        drain()
        val all = store.tasks.value
        val open = pick(all)
        assertTrue("the demo has a chat", open != null)
        val tabs = ChatHistory.tabs(open!!, all).mapTo(mutableSetOf()) { it.id }
        val other = all.firstOrNull { it.status != "archived" && it.id !in tabs }
        assertTrue("the demo has a chat outside the open one's tabs", other != null)
        compose.runOnUiThread { store.open(open.id) }
        // The chat loads off the main thread too, and opening it starts more (the read mark and the list again, me):
        // until its events show and all of that is through.
        waitFor { store.chatLoaded.value && store.events.value.isNotEmpty() }
        drain()
        assertTrue("the chat loaded", store.chatLoaded.value && store.events.value.isNotEmpty())
        // Loaded: the 4-second poll stops, so only the change a test makes is counted (a poll landing between the
        // change and the count, on a slow machine, would add its own recompositions).
        compose.runOnUiThread { store.stop() }
        drain()
        return open.id to other!!.id
    }

    /** Until a few frames pass with nothing recomposed and nothing on its way (the first load, the polls that start
     *  with the screen). */
    private fun quiesce() {
        repeat(30) {
            ChatPerf.reset()
            drain()
            if (ChatPerf.Scope.entries.all { ChatPerf.composes(it) == 0 }) return
        }
        error("the screen never came to rest")
    }

    /** Frames until no call is on its way (ChatPerf.calls: Api's reads and decodes run on other threads, in real time,
     *  so frames alone do not wait for them; a slow machine finished them only after the count began) and the main
     *  thread is idle: what a change starts is through before its count is read. */
    private fun drain() = waitFor { ChatPerf.calls.get() == 0 }

    /** Frames, in real time, until `done` holds (at most 10 s). */
    private fun waitFor(done: () -> Boolean) {
        repeat(2_000) {
            settle()
            if (done()) return
            Thread.sleep(5)
        }
        error("waited 10 s")
    }

    private fun settle() {
        repeat(10) { compose.mainClock.advanceTimeByFrame() }
        compose.waitForIdle()
    }

    @Test
    @Config(qualifiers = "w900dp-h700dp")
    fun liveEventInTheOpenChatRecomposesOnlyTheChat() {
        openDemoChat()
        quiesce()
        compose.runOnUiThread {
            store.events.value = store.events.value + ChatEvent(id = "live-1", at = System.currentTimeMillis().toDouble(), kind = "assistant", text = "One more step")
        }
        drain()
        assertTrue("the chat shows the event", ChatPerf.composes(ChatPerf.Scope.CHAT) >= 1)
        assertEquals("one derive for one event", 1, ChatPerf.derives.get())
        assertEquals("the root does not recompose", 0, ChatPerf.composes(ChatPerf.Scope.ROOT))
        assertEquals("the task list beside it does not recompose", 0, ChatPerf.composes(ChatPerf.Scope.LIST))
    }

    @Test
    @Config(qualifiers = "w900dp-h700dp")
    fun anotherChatChangingRecomposesTheListNotTheOpenChat() {
        val (_, other) = openDemoChat()
        quiesce()
        compose.runOnUiThread {
            store.tasks.value = store.tasks.value.map { if (it.id == other) it.copy(title = it.title + " (renamed)") else it }
        }
        drain()
        assertTrue("the list shows the new title", ChatPerf.composes(ChatPerf.Scope.LIST) >= 1)
        assertEquals("the open chat does not recompose", 0, ChatPerf.composes(ChatPerf.Scope.CHAT))
        assertEquals("no derive of the open chat", 0, ChatPerf.derives.get())
        assertEquals("the root does not recompose", 0, ChatPerf.composes(ChatPerf.Scope.ROOT))
    }

    @Test
    @Config(qualifiers = "w900dp-h700dp")
    fun agentTextOnItsWayRecomposesOnlyItsBubble() {
        // A chat at work without an open card (the card stays the chat's last row, below the text).
        val (open, _) = openDemoChat { all -> all.firstOrNull { it.status == "working" } }
        val bubble = androidx.compose.ui.test.hasTestTag("streaming-bubble")
        // The text's frames run on the main thread's clock: a few of them, then the frames of the screen.
        fun frames() { org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(AgentText.FRAME_MS * 2)); settle() }
        // A text starts (the push stream's `delta`, AgentText): its row comes once, at the chat's end.
        AgentText.apply(open, 0, "Looking at the failing test first.")
        repeat(20) { if (compose.onAllNodes(bubble).fetchSemanticsNodes().isEmpty()) frames() }
        compose.onNode(bubble).assertExists()
        quiesce()
        // The next pieces: the bubble recomposes, the chat, the list and the root do not.
        AgentText.apply(open, 34, " The fixture")
        AgentText.apply(open, 46, " is shared.")
        repeat(20) { if (!AgentText.of(open).shown.value.endsWith("shared.")) frames() }
        settle()
        assertEquals("Looking at the failing test first. The fixture is shared.", AgentText.of(open).shown.value)
        assertTrue("the bubble shows the new text", ChatPerf.composes(ChatPerf.Scope.STREAM) >= 1)
        assertEquals("the chat does not recompose", 0, ChatPerf.composes(ChatPerf.Scope.CHAT))
        assertEquals("no derive of the chat", 0, ChatPerf.derives.get())
        assertEquals("the task list does not recompose", 0, ChatPerf.composes(ChatPerf.Scope.LIST))
        assertEquals("the root does not recompose", 0, ChatPerf.composes(ChatPerf.Scope.ROOT))
        compose.runOnUiThread { AgentText.resetAll() }
    }

    @Test
    fun typingRecomposesTheReplyBoxNotTheChat() {
        openDemoChat()
        val box = compose.onAllNodes(hasSetTextAction()).onFirst()
        box.performClick()
        quiesce()
        box.performTextInput("Hello")
        drain()
        assertEquals("the chat does not recompose while typing", 0, ChatPerf.composes(ChatPerf.Scope.CHAT))
        assertEquals("the root does not recompose while typing", 0, ChatPerf.composes(ChatPerf.Scope.ROOT))
    }
}
