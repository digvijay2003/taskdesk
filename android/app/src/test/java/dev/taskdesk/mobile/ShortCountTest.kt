package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The short form of a count (ShortCount.kt): every case of web/count.cases.json, the same cases
 *  kit/test/count.test.mjs and the iPhone's ShortCountTests run. */
class ShortCountTest {
    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("count.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 20)
        for (c in cases) {
            val o = c.jsonObject
            val sep = o["sep"]?.jsonPrimitive?.content?.single() ?: '.'
            assertEquals(o["name"]!!.jsonPrimitive.content, o["text"]!!.jsonPrimitive.content, ShortCount.text(o["n"]!!.jsonPrimitive.double, sep))
        }
    }
}
