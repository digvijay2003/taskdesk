package dev.taskdesk.mobile

import dev.taskdesk.mobile.ui.AutomationSummary
import dev.taskdesk.mobile.ui.ErrorSummary
import dev.taskdesk.mobile.ui.JobNames
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The Automation row's one-line summary (AutomationSummary in ui/NoteRow.kt): every case of
 *  shared/items/originsummary.cases.json, the same cases as shared/items/originsummary.test.ts and the iPhone's
 *  AutomationSummaryTests. Robolectric: the job names cut at ICU's grapheme breaks (android.icu), which the plain JVM
 *  test classes do not have. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AutomationSummaryTest {
    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("originsummary.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 7)
        for (c in cases) {
            val o = c.jsonObject
            val input = o["text"]!!.jsonPrimitive.content
            assertEquals(input, o["summary"]!!.jsonPrimitive.content, AutomationSummary.of(input))
        }
        val errorCases = Json.parseToJsonElement(text).jsonObject["errorCases"]!!.jsonArray
        assertTrue(errorCases.size >= 5)
        for (c in errorCases) {
            val o = c.jsonObject
            val input = o["text"]!!.jsonPrimitive.content
            assertEquals(input, o["summary"]!!.jsonPrimitive.content, ErrorSummary.of(input))
        }
        val root = Json.parseToJsonElement(text).jsonObject
        for (c in root["jobNameCases"]!!.jsonArray) {
            val o = c.jsonObject
            val prompt = o["prompt"]!!.jsonPrimitive.content
            assertEquals(prompt, o["name"]!!.jsonPrimitive.content, JobNames.fromPrompt(prompt))
        }
        for (c in root["jobTitleCases"]!!.jsonArray) {
            val o = c.jsonObject
            val title = o["title"]!!.jsonPrimitive.content
            assertEquals(title, o["tidy"]!!.jsonPrimitive.content, JobNames.tidy(title))
        }
    }
}
