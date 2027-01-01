package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Mail text as a person reads it (MailText.kt): every case of web/mailtext.cases.json, the same cases
 *  web/inbox-rules.test.ts and the iPhone's MailTextTests run. */
class MailTextTest {
    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("mailtext.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 20)
        for (c in cases.map { it.jsonObject }) {
            val name = c["name"]!!.jsonPrimitive.content
            val input = c["text"]!!.jsonPrimitive.content
            assertEquals(name, c["readable"]!!.jsonPrimitive.content, MailText.readable(input))
            c["preview"]?.let { assertEquals(name, it.jsonPrimitive.content, MailText.preview(input)) }
        }
    }
}
