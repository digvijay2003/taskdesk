package dev.taskdesk.mobile

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/sharetargets.cases.json (the test resources include web/), the cases web/sharetargets.test.ts and
 *  ios/DreamshiftTests/ShareTargetsTests.swift run too. */
class ShareTargetsTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("sharetargets.cases.json")!!.readText()).jsonObject["cases"]!!.jsonArray

    private fun JsonObject.str(k: String) = this[k]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content

    @Test
    fun cases() {
        assertTrue(cases.size >= 5)
        for (c in cases) {
            val o = c.jsonObject
            val tasks = o["tasks"]!!.jsonArray.map { it.jsonObject }.map { t ->
                ShareTargets.Item(t.str("id")!!, t.str("title")!!, t.str("cwd"))
            }
            assertEquals(o.str("name"), o["ids"]!!.jsonArray.map { it.jsonPrimitive.content }, ShareTargets.ids(tasks, o.str("query").orEmpty()))
        }
    }
}
