package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.json
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** Every case of web/chatend.cases.json (the test resources include web/), the cases web/chattail.test.ts runs too. */
class ChatEndTest {
    @Test
    fun chatEndCases() {
        val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("chatend.cases.json")!!.readText()).jsonObject["cases"]!!.jsonArray
        for (c in cases.map { it.jsonObject }) {
            val name = c["name"]!!.jsonPrimitive.content
            val events = c["events"]!!.jsonArray.map { json.decodeFromJsonElement(ChatEvent.serializer(), it) }
            val end = ChatEnd.of(events, c["keep"]!!.jsonPrimitive.int)
            assertEquals(name, c["kept"]!!.jsonArray.map { it.jsonPrimitive.content }, end.at.map { events[it].id })
            assertEquals(name, c["from"]!!.jsonPrimitive.content, events[end.start].id)
            assertEquals(name, c["older"]!!.jsonPrimitive.int, end.older)
            // What the cache saves (encodeEvents): the kept events in chat order, or the list as it is when it is short.
            val trimmed = ChatEnd.trim(events, c["keep"]!!.jsonPrimitive.int)
            assertEquals(name, if (events.size <= c["keep"]!!.jsonPrimitive.int) events.map { it.id } else end.at.map { events[it].id }, trimmed.map { it.id })
        }
    }
}
