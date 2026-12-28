package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The agent's text on its way (AgentText.kt, server/mobilestream.ts `event: delta`): pieces put together by their
 *  UTF-16 offset, split into finished paragraphs and the one being written. The iPhone's AgentTextTests, 1:1, and the
 *  per-task box (frames, end, settle). */
class AgentTextTest {
    @After fun clean() {
        AgentText.resetAll()
        AgentText.now = { System.currentTimeMillis() }
    }

    @Test
    fun piecesAddUpAndZeroStartsANewText() {
        val m = DeltaMerge()
        assertTrue(m.apply(0, "Hello "))
        assertTrue(m.apply(6, "world"))
        assertEquals("Hello world", m.text)
        assertTrue(m.apply(0, "Again"))
        assertEquals("Again", m.text)
        assertEquals(5, m.units)
    }

    @Test
    fun aMissedPieceChangesNothing() {
        val m = DeltaMerge()
        m.apply(0, "abc")
        assertFalse(m.apply(10, "x"))
        assertFalse(m.apply(1, "x"))
        assertEquals("abc", m.text)
    }

    @Test
    fun offsetsCountUTF16LikeTheServer() {
        val m = DeltaMerge()
        m.apply(0, "a😀") // 1 + 2 units
        assertEquals(3, m.units)
        assertTrue(m.apply(3, "é"))
        assertEquals("a😀é", m.text)
        // A piece that ends in the middle of a surrogate pair: the next one goes on after that one unit.
        val half = DeltaMerge()
        half.apply(0, "\uD83D")
        assertTrue(half.apply(1, "\uDE00!"))
        assertEquals("😀!", half.text)
        assertEquals(3, half.units)
    }

    @Test
    fun endKeepsTheTextUntilANewOneStarts() {
        val m = DeltaMerge()
        m.end()
        assertFalse("nothing to end", m.ended)
        m.apply(0, "done text")
        m.end()
        assertTrue(m.ended)
        assertEquals("done text", m.text)
        assertFalse("an ended text takes no more", m.apply(9, "more"))
        m.apply(0, "next")
        assertFalse(m.ended)
    }

    @Test
    fun splitFinishedParagraphsFromTheOneBeingWritten() {
        assertEquals("", DeltaMerge.split("Just one line").done)
        assertEquals("Just one line", DeltaMerge.split("Just one line").tail)
        val s = DeltaMerge.split("First **para**.\n\nSecond one is be")
        assertEquals("First **para**.", s.done)
        assertEquals("Second one is be", s.tail)
        val three = DeltaMerge.split("a\n\nb\n\nc")
        assertEquals("a\n\nb", three.done)
        assertEquals("c", three.tail)
    }

    @Test
    fun splitNeverInsideACodeBlock() {
        val s = DeltaMerge.split("Intro\n\n```\nlet a = 1\n\nlet b = 2")
        assertEquals("Intro", s.done)
        assertEquals("```\nlet a = 1\n\nlet b = 2", s.tail)
        val closed = DeltaMerge.split("```\nx\n\ny\n```\n\nAfter")
        assertEquals("```\nx\n\ny\n```", closed.done)
        assertEquals("After", closed.tail)
    }

    @Test
    fun shownWhenTheNewestAgentMessageStartsWithIt() {
        val events = listOf(
            ChatEvent(id = "1", at = 1.0, kind = "assistant", text = "Older message"),
            ChatEvent(id = "2", at = 2.0, kind = "tool", text = null),
            ChatEvent(id = "3", at = 3.0, kind = "assistant", text = "The whole new message.\n"),
        )
        assertTrue(DeltaMerge.shown("The whole new", events))
        assertTrue(DeltaMerge.shown("The whole new message.  ", events))
        assertFalse("only the newest message counts", DeltaMerge.shown("Older", events))
        assertFalse(DeltaMerge.shown("  ", events))
        assertFalse(DeltaMerge.shown("x", emptyList()))
    }

    @Test
    fun deltaEventData() {
        val d = StreamEvent.delta("{\"id\":\"t1\",\"at\":12,\"text\":\"hi \\ud83d\\ude00\"}")
        assertEquals("t1", d?.id)
        assertEquals(12, d?.at)
        assertEquals("hi 😀", d?.text)
        assertNull(StreamEvent.delta("{\"id\":\"t1\",\"at\":-1,\"text\":\"x\"}"))
        assertNull(StreamEvent.delta("{\"id\":\"t1\",\"text\":\"x\"}"))
        assertNull(StreamEvent.delta("nope"))
    }

    @Test
    fun deltaEventsParse() {
        val p = SSEParser()
        val got = "event: delta\ndata: {\"id\":\"t\",\"at\":0,\"text\":\"a\"}\n\nevent: delta-end\ndata: {\"id\":\"t\"}\n\n"
            .split("\n").mapNotNull { p.line(it) }
        assertEquals(listOf("delta", "delta-end"), got.map { it.event })
        assertEquals("t", StreamEvent.taskId(got[1].data))
    }

    private fun waitFor(what: () -> Boolean) = runBlocking { withTimeout(3_000) { while (!what()) delay(5) } }

    @Test
    fun theBoxShowsThePiecesAFrameLater() {
        val box = AgentText.of("at-frame")
        AgentText.apply("at-frame", 0, "Hel")
        AgentText.apply("at-frame", 3, "lo")
        waitFor { box.shown.value == "Hello" }
        assertTrue(box.active.value)
        // A missed piece changes nothing; the same box for the same task.
        AgentText.apply("at-frame", 9, "x")
        Thread.sleep(AgentText.FRAME_MS * 3)
        assertEquals("Hello", AgentText.of("at-frame").shown.value)
    }

    @Test
    fun anEndedTextGoesWhenTheChatShowsItsMessage() {
        val box = AgentText.of("at-settle")
        var ended = 0
        box.onEnd = { ended++ }
        AgentText.apply("at-settle", 0, "The answer is 4")
        waitFor { box.shown.value.isNotEmpty() }
        val loadBefore = System.currentTimeMillis() - 1_000
        // Not ended yet: a load that shows it changes nothing (the agent may still write).
        box.settle(listOf(ChatEvent(id = "m", kind = "assistant", text = "The answer is 4.")), loadBefore)
        assertEquals("The answer is 4", box.shown.value)
        AgentText.end("at-settle")
        assertEquals(1, ended)
        // An older load without the message keeps it.
        box.settle(listOf(ChatEvent(id = "u", kind = "user", text = "2+2?")), loadBefore)
        assertEquals("The answer is 4", box.shown.value)
        // The chat shows the message: it goes in the same moment.
        box.settle(listOf(ChatEvent(id = "m", kind = "assistant", text = "The answer is 4.")), loadBefore)
        assertEquals("", box.shown.value)
        assertFalse(box.active.value)
    }

    @Test
    fun aLoadThatBeganAfterTheEndClearsIt() {
        var t = 1_000_000L
        AgentText.now = { t }
        val box = AgentText.of("at-after")
        AgentText.apply("at-after", 0, "Turn ended without a message")
        waitFor { box.shown.value.isNotEmpty() }
        AgentText.end("at-after")
        box.settle(emptyList(), loadStarted = t - 1)
        assertEquals("a load from before the end keeps it", "Turn ended without a message", box.shown.value)
        t += 10
        box.settle(emptyList(), loadStarted = t)
        assertEquals("", box.shown.value)
    }

    @Test
    fun theStreamComingBackEndsEveryTextAndAnotherServerClearsThem() {
        val a = AgentText.of("at-a")
        AgentText.apply("at-a", 0, "one")
        waitFor { a.shown.value == "one" }
        AgentText.staleAll()
        // Ended: a piece after it is not taken; a new text from 0 is.
        AgentText.apply("at-a", 3, " more")
        Thread.sleep(AgentText.FRAME_MS * 3)
        assertEquals("one", a.shown.value)
        AgentText.apply("at-a", 0, "one more")
        waitFor { a.shown.value == "one more" }
        AgentText.resetAll()
        assertEquals("", a.shown.value)
    }

    @Test
    fun theDemoTextStays() {
        AgentText.demo("at-demo", "Writing…")
        val box = AgentText.of("at-demo")
        assertEquals("Writing…", box.shown.value)
        AgentText.end("at-demo")
        AgentText.staleAll()
        box.settle(emptyList(), loadStarted = Long.MAX_VALUE)
        assertEquals("Writing…", box.shown.value)
    }
}
