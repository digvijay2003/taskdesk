package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.AskPage
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.Option
import dev.taskdesk.mobile.api.json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A card with several questions (ask_user `more`): every case of web/multiask.cases.json (the test resources include
 *  web/), the cases web/multiask.test.ts and ios/DreamshiftTests/MultiAskTests.swift run too. */
class MultiAskTest {
    private val cases = json.parseToJsonElement(javaClass.classLoader!!.getResource("multiask.cases.json")!!.readText()).jsonObject
    private val ask = cases["ask"]!!.jsonObject
    private val pages = MultiAsk.pages(
        ask["question"]!!.jsonPrimitive.content,
        json.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(Option.serializer()), ask["options"]!!),
        null,
        json.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(AskPage.serializer()), ask["more"]!!),
    )

    /** The cases' card as the server's event (`ask` with an id, time and kind). */
    private val card = json.decodeFromJsonElement(ChatEvent.serializer(), JsonObject(ask + mapOf("id" to JsonPrimitive("a1"), "at" to JsonPrimitive(1), "kind" to JsonPrimitive("ask"))))

    private fun ints(o: JsonObject, k: String) = o[k]!!.jsonArray.map { it.jsonPrimitive.int }
    private fun str(o: JsonObject, k: String): String? = o[k]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content

    @Test
    fun pages() {
        val want = cases["pages"]!!.jsonArray.map { it.jsonObject }
        assertEquals(want.map { it["question"]!!.jsonPrimitive.content }, pages.map { it.question })
        assertEquals(want.map { w -> w["labels"]!!.jsonArray.map { it.jsonPrimitive.content } }, pages.map { p -> p.options.map { it.label } })
        assertEquals(want.map { it["multi"]!!.jsonPrimitive.boolean }, pages.map { it.multi == true })
    }

    @Test
    fun pickCases() {
        val list = cases["picks"]!!.jsonArray.map { it.jsonObject }
        assertTrue(list.size >= 8)
        for (c in list) {
            val name = c["name"]!!.jsonPrimitive.content
            val page = pages[c["page"]!!.jsonPrimitive.int]
            var s = MultiAsk.PageState()
            for (i in ints(c, "picks")) s = MultiAsk.pick(page, s, i)
            str(c, "other")?.let { if (s.other != null) s = s.copy(other = it) }
            if (c["again"]?.jsonPrimitive?.boolean == true) s = MultiAsk.pick(page, s, -1)
            assertEquals(name, ints(c, "picked"), s.picked)
            assertEquals(name, c["otherOn"]!!.jsonPrimitive.boolean, s.other != null)
            assertEquals(name, c["answered"]!!.jsonPrimitive.boolean, MultiAsk.answered(s))
            assertEquals(name, c["answer"]!!.jsonPrimitive.content, MultiAsk.answer(page, s))
        }
    }

    @Test
    fun answerCases() {
        for (c in cases["answers"]!!.jsonArray.map { it.jsonObject }) {
            val states = c["states"]!!.jsonArray.map { it.jsonObject }.map {
                MultiAsk.PageState(ints(it, "picked"), str(it, "other"), it["skipped"]!!.jsonPrimitive.boolean)
            }
            val text = c["text"]!!.jsonPrimitive.content
            assertEquals(c["name"]!!.jsonPrimitive.content, text, MultiAsk.text(pages, states))
            assertTrue(MultiAsk.isPagedAnswer(card, text))
            assertFalse(Cards.sideQuestion(card, text))
        }
    }

    /** The card reads `more` from the server's event; only a card with options of its own shows as pages. */
    @Test
    fun pagedFromEvent() {
        val e = json.decodeFromString(ChatEvent.serializer(), """{"id":"a1","at":1,"kind":"ask","question":"Q?","options":[{"label":"A"}],"more":[{"question":"R?","options":[{"label":"B"}],"multi":true}]}""")
        assertTrue(MultiAsk.paged(e))
        assertEquals(2, MultiAsk.pages(e).size)
        assertFalse(MultiAsk.paged(e.copy(more = null)))
    }
}
