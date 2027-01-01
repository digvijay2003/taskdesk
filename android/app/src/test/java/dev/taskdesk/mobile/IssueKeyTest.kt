package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.TaskItem
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The issue key rule (IssueKey.kt): every case of web/issuekey.cases.json, the same cases web/issuekey.test.ts and the
 *  iPhone's IssueKeyTests run. */
class IssueKeyTest {
    @Test fun everyCase() {
        val text = javaClass.classLoader!!.getResource("issuekey.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size > 0)
        for (c in cases) {
            val o = c.jsonObject
            val input = o["in"]!!.jsonPrimitive.content
            assertEquals(input, IssueKey.Split(o["title"]!!.jsonPrimitive.content, o["key"]?.jsonPrimitive?.content), IssueKey.split(input))
        }
    }

    @Test fun theListRowShowsTheTitleWithoutTheKey() {
        assertEquals("Fix login", RowStatus.title(TaskItem(id = "a", title = "Fix login (LIN-12)", updatedAt = 1.0)))
    }
}
