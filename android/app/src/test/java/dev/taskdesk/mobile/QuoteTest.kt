package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/quote.cases.json (the test resources include web/), the cases web/quote.test.ts and
 *  ios/DreamshiftTests/QuoteTests.swift run too. */
class QuoteTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("quote.cases.json")!!.readText()).jsonObject

    @Test
    fun splitCases() {
        val list = cases["split"]!!.jsonArray
        assertTrue(list.size >= 8)
        for (c in list) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val (quote, body) = Quotes.split(o["text"]!!.jsonPrimitive.content)
            val want = o["quote"]
            if (want == null || want is JsonNull) assertNull(name, quote)
            else assertEquals(name, Quote(want.jsonObject["who"]!!.jsonPrimitive.content, want.jsonObject["excerpt"]!!.jsonPrimitive.content), quote)
            assertEquals(name, o["body"]!!.jsonPrimitive.content, body)
        }
    }

    @Test
    fun excerptCases() {
        val list = cases["excerpt"]!!.jsonArray
        assertTrue(list.size >= 7)
        for (c in list) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val e = Quotes.excerptOf(o["text"]!!.jsonPrimitive.content)
            assertEquals(name, o["excerpt"]!!.jsonPrimitive.content, e)
            assertTrue(name, e.length <= Quotes.CHARS + 2)
        }
    }

    @Test
    fun sourceCases() {
        val list = cases["source"]!!.jsonArray
        assertTrue(list.size >= 3)
        for (c in list) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val events = o["events"]!!.jsonArray.map { ChatEvent(id = it.jsonObject["id"]!!.jsonPrimitive.content, kind = "assistant", text = it.jsonObject["text"]!!.jsonPrimitive.content) }
            val reply = o["reply"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content
            val want = o["source"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content
            assertEquals(name, want, Quotes.sourceOf(events, Quote("the agent's message", o["excerpt"]!!.jsonPrimitive.content), reply)?.id)
        }
    }

    @Test
    fun roundTrip() {
        val q = Quote("the agent's message", Quotes.excerptOf("Line one\nLine two\n\n- item"))
        val sent = Quotes.withQuote("My answer\n\nwith two paragraphs", q)
        assertEquals(q to "My answer\n\nwith two paragraphs", Quotes.split(sent))
        // An empty text (files only) still carries the quote.
        assertEquals(Quote("my message", "x"), Quotes.split(Quotes.withQuote("", Quote("my message", "x"))).first)
        // No quote or an empty one leaves the text.
        assertEquals("hi", Quotes.withQuote("hi", null))
        assertEquals("hi", Quotes.withQuote("hi", Quote("my message", " ")))
    }

    @Test
    fun unicodeSpacesCollapseLikeTheWeb() {
        assertEquals("a b", Quotes.excerptOf("a\u00A0\u2003 b"))
    }

    @Test
    fun replyToReply() {
        val first = Quotes.withQuote("Yes", Quote("the agent's message", "Merge?"))
        val second = Quotes.withQuote("And deploy", Quote("my message", Quotes.excerptOf(first)))
        val (q, body) = Quotes.split(second)
        assertEquals("Yes", q?.excerpt)
        assertEquals("And deploy", body)
    }

    @Test
    fun whoAndLabel() {
        val name = { id: String -> if (id == "alice") "Alice" else id }
        assertEquals("the agent's message", Quotes.whoOf("assistant", null, null, "tim", name))
        assertEquals("my message", Quotes.whoOf("user", "person", "tim", "tim", name))
        assertEquals("my message", Quotes.whoOf("user", "person", null, "tim", name))
        assertEquals("Alice's message", Quotes.whoOf("user", "person", "alice", "tim", name))
        assertEquals("the coordinator's message", Quotes.whoOf("user", "coordinator", null, "tim", name))
        assertEquals("Agent", Quote("the agent's message", "x").label)
        assertEquals("You", Quote("my message", "x").label)
        assertEquals("Alice", Quote("Alice's message", "x").label)
    }

    @Test
    fun sourceIsNewest() {
        val evs = listOf(
            ChatEvent(id = "1", kind = "assistant", text = "Shall I merge?"),
            ChatEvent(id = "2", kind = "assistant", text = "Other"),
            ChatEvent(id = "3", kind = "assistant", text = "Shall I merge?"),
        )
        assertEquals("3", Quotes.sourceOf(evs, Quote("x", "Shall I merge?"))?.id)
        assertNull(Quotes.sourceOf(evs, Quote("x", "nope")))
    }
}
