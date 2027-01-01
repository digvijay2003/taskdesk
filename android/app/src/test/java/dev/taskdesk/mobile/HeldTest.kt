package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** An action held for the chat owner's OK: every case of web/held.cases.json, the same cases web/held.test.ts runs. */
class HeldTest {
    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("held.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size > 3)
        for (c in cases) {
            val o = c.jsonObject
            val want = (o["text"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            assertEquals(o["name"]!!.jsonPrimitive.content, want, Held.text(o["answer"].toString()))
        }
    }
}
