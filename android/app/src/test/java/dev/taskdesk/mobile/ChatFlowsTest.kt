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
 * open chat recomposes the chat only, a change of another chat in the list the list only, and typing neither
 * (.claude/rules/mobile-smooth.md, "Android").
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatFlowsTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val store: Store get() = ViewModelProvider(compose.activity)[Store::class.java]

    /** The demo with its first chat open and loaded, and a chat of the list that is not one of its tabs. */
    private fun openDemoChat(): Pair<String, String> {
        compose.mainClock.autoAdvance = false
        compose.runOnUiThread { store.tryDemo() }
        // The demo's list loads off the main thread: frames until it is there.
        repeat(50) { if (store.tasks.value.count { it.status != "archived" } < 2) settle() }
        val all = store.tasks.value
        val open = all.firstOrNull { it.status != "archived" }
        assertTrue("the demo has a chat", open != null)
        val tabs = ChatHistory.tabs(open!!, all).mapTo(mutableSetOf()) { it.id }
        val other = all.firstOrNull { it.status != "archived" && it.id !in tabs }
        assertTrue("the demo has a chat outside the open one's tabs", other != null)
        compose.runOnUiThread { store.open(open.id) }
        // The chat loads off the main thread too: frames until its events are there.
        repeat(50) { if (!store.chatLoaded.value || store.events.value.isEmpty()) settle() }
        assertTrue("the chat loaded", store.chatLoaded.value && store.events.value.isNotEmpty())
        // Loaded: the 4-second poll stops, so only the change a test makes is counted (a poll landing between the
        // change and the count, on a slow machine, would add its own recompositions).
        compose.runOnUiThread { store.stop() }
        settle()
        return open.id to other!!.id
    }

    /** Until a few frames pass with nothing recomposed (the first load, the polls that start with the screen). */
    private fun quiesce() {
        repeat(30) {
            ChatPerf.reset()
            settle()
            if (ChatPerf.Scope.entries.all { ChatPerf.composes(it) == 0 }) return
        }
        error("the screen never came to rest")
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
        settle()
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
        settle()
        assertTrue("the list shows the new title", ChatPerf.composes(ChatPerf.Scope.LIST) >= 1)
        assertEquals("the open chat does not recompose", 0, ChatPerf.composes(ChatPerf.Scope.CHAT))
        assertEquals("no derive of the open chat", 0, ChatPerf.derives.get())
        assertEquals("the root does not recompose", 0, ChatPerf.composes(ChatPerf.Scope.ROOT))
    }

    @Test
    fun typingRecomposesTheReplyBoxNotTheChat() {
        openDemoChat()
        val box = compose.onAllNodes(hasSetTextAction()).onFirst()
        box.performClick()
        quiesce()
        box.performTextInput("Hello")
        settle()
        assertEquals("the chat does not recompose while typing", 0, ChatPerf.composes(ChatPerf.Scope.CHAT))
        assertEquals("the root does not recompose while typing", 0, ChatPerf.composes(ChatPerf.Scope.ROOT))
    }
}
