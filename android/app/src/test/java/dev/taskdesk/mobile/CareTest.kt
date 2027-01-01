package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.CareFailure
import dev.taskdesk.mobile.api.CareStatus
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/care.cases.json (the test resources include web/), the cases web/care.test.ts and
 *  ios/DreamshiftTests/CareTests.swift run too. */
class CareTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("care.cases.json")!!.readText()).jsonObject
    private fun s(o: JsonObject, k: String) = o[k]!!.jsonPrimitive.content

    @Test
    fun stateCases() {
        val list = cases["state"]!!.jsonArray
        assertTrue(list.size >= 6)
        for (c in list) {
            val o = c.jsonObject
            val i = o["in"]!!.jsonObject
            val f = CareFailure(
                id = "f_1", kind = "run-failed", task = "t", title = "Mail", text = "Failed: x",
                fixedAt = i["fixedAt"]?.jsonPrimitive?.doubleOrNull,
                repair = i["repair"]?.let { json.decodeFromJsonElement(CareFailure.Repair.serializer(), it) },
                report = i["report"]?.let { json.decodeFromJsonElement(CareFailure.Report.serializer(), it) },
            )
            val out = o["out"]!!.jsonObject
            assertEquals(s(o, "name"), CareRules.Label(s(out, "text"), s(out, "tone")), CareRules.failureState(f))
        }
    }

    @Test
    fun kindCases() {
        for (c in cases["kind"]!!.jsonArray) { val o = c.jsonObject; assertEquals(s(o, "out"), CareRules.kindLabel(s(o, "in"))) }
    }

    @Test
    fun updateCases() {
        for (c in cases["update"]!!.jsonArray) {
            val o = c.jsonObject
            val u = json.decodeFromJsonElement(CareStatus.Update.serializer(), o["in"]!!)
            val out = o["out"]!!.jsonObject
            assertEquals(s(o, "name"), CareRules.Line(s(out, "text"), out["warn"]!!.jsonPrimitive.booleanOrNull!!), CareRules.updateLine(u))
        }
    }

    @Test
    fun nightlyCases() {
        for (c in cases["nightly"]!!.jsonArray) {
            val o = c.jsonObject
            val n = json.decodeFromJsonElement(CareStatus.Nightly.serializer(), o["in"]!!)
            assertEquals(s(o, "name"), s(o, "out"), CareRules.nightlyLine(n, o["now"]!!.jsonPrimitive.doubleOrNull!!))
        }
    }

    @Test
    fun reportChoices() {
        val want = cases["reports"]!!.jsonArray.map { val o = it.jsonObject; s(o, "id") + "=" + s(o, "label") }
        assertEquals(want, CareRules.reports.map { it.first + "=" + it.second })
    }

    /** Update settings › Versions (web/devices.ts deviceRows). */
    @Test
    fun deviceCases() {
        val list = cases["devices"]!!.jsonArray
        assertTrue(list.isNotEmpty())
        for (c in list) {
            val o = c.jsonObject
            val input = o["in"]!!.jsonArray.map { json.decodeFromJsonElement(SeenDevice.serializer(), it) }
            val want = o["out"]!!.jsonArray.map { json.decodeFromJsonElement(DeviceRow.serializer(), it) }
            assertEquals(s(o, "name"), want, CareRules.deviceRows(input))
        }
    }

    /** The update's steps (web/updateprogress.ts updateView). */
    @Test
    fun progressCases() {
        for (c in cases["progress"]!!.jsonArray) {
            val o = c.jsonObject
            val v = CareRules.updateView(json.decodeFromJsonElement(UpdateFeed.serializer(), o["in"]!!))
            val want = json.decodeFromJsonElement(UpdateProgressView.serializer(), o["out"]!!)
            assertTrue(s(o, "name"), kotlin.math.abs(v.percent - want.percent) < 0.06)
            assertEquals(s(o, "name"), want, v.copy(percent = want.percent))
        }
    }

    /** A server's update state as a feed (web/updateprogress.ts serverFeed). */
    @Test
    fun feedCases() {
        for (c in cases["feed"]!!.jsonArray) {
            val o = c.jsonObject
            val i = o["in"]!!.jsonObject
            val srv = i["s"]?.takeIf { it !is kotlinx.serialization.json.JsonNull }?.let { json.decodeFromJsonElement(dev.taskdesk.mobile.api.ServerUpdate.serializer(), it) }
            val before = i["before"]?.let { json.decodeFromJsonElement(UpdateBefore.serializer(), it) }
            val f = CareRules.serverFeed(srv, i["askedAt"]!!.jsonPrimitive.doubleOrNull!!, i["unreachable"]?.jsonPrimitive?.booleanOrNull ?: false, before)
            val out = o["out"]!!.jsonObject
            assertEquals(s(o, "name"), s(out, "phase") to out["message"]?.jsonPrimitive?.content, f.phase to f.message)
        }
    }

    /** Update now's answer from an older server has none of the server's own state: no `before`, the feed goes by askedAt. */
    @Test
    fun olderServersUpdateNowAnswerHasNoBefore() {
        assertEquals(null, CareRules.serverBefore(null))
        assertEquals(null, CareRules.serverBefore(dev.taskdesk.mobile.api.ServerUpdate(installed = true, state = "checking")))
        assertEquals(UpdateBefore("abc1234", 5.0, null), CareRules.serverBefore(dev.taskdesk.mobile.api.ServerUpdate(running = "abc1234", checkedAt = 5.0)))
        assertEquals(UpdateBefore(null, null, 7.0), CareRules.serverBefore(dev.taskdesk.mobile.api.ServerUpdate(updatedAt = 7.0)))
    }
}
