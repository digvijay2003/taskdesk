package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset

/** DateText: every case of web/datetext.cases.json, the same cases web/dayyear.test.ts and the iPhone's DateTextTests
 *  run. Times there are wall-clock times; read here in UTC. */
class DateTextTest {
    @Test fun everyCase() {
        val text = javaClass.classLoader!!.getResource("datetext.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 30)
        val utc = ZoneOffset.UTC
        fun ms(s: String) = LocalDateTime.parse(s).toInstant(utc).toEpochMilli()
        val wrong = mutableListOf<String>()
        for (c in cases) {
            val o = c.jsonObject
            fun s(k: String) = o[k]?.jsonPrimitive?.content
            val lang = I18n.langOf(s("lang"))
            val got = when {
                s("day") != null -> DateText.day(LocalDateTime.parse(s("day")), o["year"]?.jsonPrimitive?.booleanOrNull == true, lang)
                s("weekday") != null -> DateText.weekday(LocalDateTime.parse(s("weekday")), lang)
                else -> DateText.stamp(ms(s("stamp")!!), ms(s("now")!!), utc, lang)
            }
            if (got != s("want")) wrong += "${s("name")}: got \"$got\", want \"${s("want")}\""
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    @Test fun `a stamp counts the days of the zone it is given`() {
        val noon = LocalDateTime.parse("2026-12-18T12:00").toInstant(ZoneOffset.UTC).toEpochMilli()
        val late = LocalDateTime.parse("2026-12-18T23:30").toInstant(ZoneOffset.UTC).toEpochMilli()
        // 23:30 UTC on the 18th is the 19th, 08:30 in Tokyo: another day there (a Bot's first check in its own zone).
        assertEquals("Sat 08:30", DateText.stamp(late, noon, ZoneId.of("Asia/Tokyo"), Lang.EN))
        assertEquals("23:30", DateText.stamp(late, noon, ZoneOffset.UTC, Lang.EN))
    }
}
