package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/textin.cases.json (web/textin.test.ts and the iPhone's TextInTests run them too). */
class TextInTest {
    private val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("textin.cases.json")!!.readText()).jsonObject
    private fun cases(k: String) = file[k]!!.jsonArray.map { it.jsonObject }
    private fun str(c: Map<String, kotlinx.serialization.json.JsonElement>, k: String) = c[k]!!.jsonPrimitive.content
    private fun strOrNull(e: kotlinx.serialization.json.JsonElement?) = if (e == null || e is JsonNull) null else e.jsonPrimitive.content

    @Test
    fun plain() {
        assertTrue(cases("plain").size > 10)
        for (c in cases("plain")) assertEquals("${str(c, "in")} (${str(c, "why")})", str(c, "out"), TextIn.plain(str(c, "in")))
    }

    @Test
    fun numbers() {
        for (c in cases("number")) {
            val o = c["out"]
            val want = if (o == null || o is JsonNull) null else o.jsonPrimitive.double
            assertEquals(c["in"].toString(), want, TextIn.parseNumber(str(c, "in")))
        }
    }

    @Test
    fun triggers() {
        assertTrue(cases("trigger").size > 10)
        for (c in cases("trigger")) {
            val text = str(c, "text")
            val o = c["out"]
            val want = if (o == null || o is JsonNull) null else TextIn.Trigger(o.jsonObject["start"]!!.jsonPrimitive.int, o.jsonObject["query"]!!.jsonPrimitive.content)
            assertEquals("$text ${str(c, "sign")} (${str(c, "why")})", want, TextIn.triggerAt(text, text.length, str(c, "sign"), c["max"]!!.jsonPrimitive.int))
        }
    }

    /** JsSpace (the class and isSpace) holds exactly the code points of JavaScript's \s that the web checked. */
    @Test
    fun spaces() {
        val want = file["spaces"]!!.jsonArray.map { it.jsonPrimitive.content.toInt(16) }
        assertTrue(want.size > 20)
        // A shorthand class means something else on a phone (ICU) than here on the JVM, so the list spells out every sign.
        for (short in listOf("\\s", "\\S", "\\h", "\\v", "\\p")) assertTrue("no $short in JsSpace.CLASS", short !in JsSpace.CLASS)
        val cls = Regex("[${JsSpace.CLASS}]")
        val inClass = mutableListOf<Int>()
        val byIsSpace = mutableListOf<Int>()
        for (cp in 0..0xFFFF) {
            if (cp in 0xD800..0xDFFF) continue
            if (cls.matches(String(Character.toChars(cp)))) inClass += cp
            if (JsSpace.isSpace(cp)) byIsSpace += cp
        }
        assertEquals(want, inClass)
        assertEquals(want, byIsSpace)
    }

    @Test
    fun slashDrafts() {
        for (c in cases("slash")) assertEquals(str(c, "in"), strOrNull(c["out"]), TextIn.slashDraft(str(c, "in")))
    }
}
