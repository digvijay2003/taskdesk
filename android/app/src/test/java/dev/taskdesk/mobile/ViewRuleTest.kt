package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Every case of web/view.cases.json (the test resources include web/: app/build.gradle.kts), the cases web/view.test.ts
 * and ios/DreamshiftTests/ViewTests.swift run too.
 */
class ViewRuleTest {
    private data class T(
        override val status: String, override val busy: Boolean, override val pending: String?, override val asking: Boolean?,
        override val remindAt: Double?, override val hasWorkflow: Boolean, override val isBot: Boolean,
    ) : ViewTask

    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("view.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size > 10)
        val now = 1_800_000_000_000.0
        for (c in cases) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val view = o["view"]!!.jsonPrimitive.content
            val t = o["task"] as JsonObject
            fun b(k: String) = t[k]?.jsonPrimitive?.booleanOrNull
            val task = T(
                status = t["status"]!!.jsonPrimitive.content,
                busy = b("busy") == true,
                pending = t["pending"]?.jsonPrimitive?.contentOrNull,
                asking = b("asking"),
                remindAt = t["remindIn"]?.jsonPrimitive?.doubleOrNull?.let { now + it * 1000 },
                hasWorkflow = b("workflow") == true,
                isBot = b("bot") == true,
            )
            if (view == "bots") {
                assertTrue(name, ViewRule.botAway(task, now, botsOn = true))
                assertEquals(name, View.WORKFLOWS, ViewRule.viewOf(task, now))
                assertFalse("$name, Bots off", ViewRule.botAway(task, now, botsOn = false))
            } else {
                assertFalse(name, ViewRule.botAway(task, now, botsOn = true))
                assertEquals(name, View.valueOf(view.uppercase()), ViewRule.viewOf(task, now))
            }
        }
    }

    @Test
    fun segments() {
        assertEquals(Segment.ACTIVE, Segment.of(View.INPUT))
        assertEquals(Segment.ACTIVE, Segment.of(View.WORKING))
        assertEquals(Segment.LATER, Segment.of(View.REMINDERS))
        assertEquals(Segment.ARCHIVE, Segment.of(View.ARCHIVED))
        assertEquals(Segment.FLOWS, Segment.of(View.WORKFLOWS))
    }
}
