package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.ui.sectionsWithPins
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pinned tasks: every case of web/pins.cases.json, as web/pins.test.ts and the iPhone's PinsTests. */
class PinsTest {
    private val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("pins.cases.json")!!.readText()).jsonObject
    private fun pinsOf(o: JsonObject?) = o?.mapValues { it.value.jsonPrimitive.double }
    private val tasks = file["tasks"]!!.jsonArray.map {
        val t = it.jsonObject
        TaskItem(
            t["id"]!!.jsonPrimitive.content, status = t["status"]!!.jsonPrimitive.content,
            pins = pinsOf(t["pins"] as? JsonObject), pinned = t["pinned"]?.jsonPrimitive?.doubleOrNull,
            owner = t["owner"]?.jsonPrimitive?.content,
        )
    }
    private fun task(id: String) = tasks.first { it.id == id }

    @Test fun everyCase() {
        val cases = file["cases"]!!.jsonArray
        assertTrue(cases.size > 5)
        for (c in cases) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val t = task(o["task"]!!.jsonPrimitive.content)
            val who = o["who"]!!.jsonPrimitive.content
            assertEquals("$name: at", o["at"]!!.jsonPrimitive.double, Pins.at(t, who), 0.0)
            assertEquals("$name: pinned", o["pinned"]!!.jsonPrimitive.boolean, Pins.isPinned(t, who))
        }
        for (c in file["after"]!!.jsonArray) {
            val o = c.jsonObject
            val t = task(o["task"]!!.jsonPrimitive.content)
            val got = Pins.after(t, o["who"]!!.jsonPrimitive.content, o["on"]!!.jsonPrimitive.boolean, o["now"]!!.jsonPrimitive.double)
            assertEquals(o["name"]!!.jsonPrimitive.content, pinsOf(o["pins"]!!.jsonObject), got)
        }
        for (c in file["order"]!!.jsonArray) {
            val o = c.jsonObject
            val ids = o["ids"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(o["name"]!!.jsonPrimitive.content, ids, Pins.group(tasks, o["who"]!!.jsonPrimitive.content).map { it.id })
        }
    }

    @Test fun pinnedGroupOnTopAndOutOfTheRest() {
        val a = TaskItem("a", status = "input")
        val b = TaskItem("b", status = "input", pins = mapOf("" to 5.0))
        val w = TaskItem("w", status = "working", busy = true, pins = mapOf("" to 9.0))
        val rows = listOf(View.INPUT to a, View.INPUT to b)
        val s = sectionsWithPins(rows, listOf(a, b, w), Segment.ACTIVE, "")
        assertEquals(listOf("Pinned · 2", "Chats · 1"), s.map { it.head })
        assertEquals(listOf("b", "w"), s[0].rows.map { it.second.id })
        assertEquals(listOf("a"), s[1].rows.map { it.second.id })
        // Archive shows as it is; another person sees no pins.
        assertEquals(listOf<String?>(null), sectionsWithPins(rows, listOf(a, b, w), Segment.ARCHIVE, "").map { it.head })
        assertEquals(listOf<String?>(null), sectionsWithPins(rows, listOf(a, b, w), Segment.ACTIVE, "bob").map { it.head })
    }

    @Test fun pinnedTeammateTaskStaysVisibleWhenRowsAreFilteredToMine() {
        val mine = TaskItem("mine", status = "input", owner = "alice")
        val timPinned = TaskItem("tim", status = "input", owner = "tim", pins = mapOf("alice" to 10.0))
        val timOther = TaskItem("tim2", status = "input", owner = "tim")
        val rows = listOf(View.INPUT to mine)
        val s = sectionsWithPins(rows, listOf(mine, timPinned, timOther), Segment.ACTIVE, "alice")
        assertEquals(listOf("Pinned · 1", "Chats · 1"), s.map { it.head })
        assertEquals(listOf("tim"), s[0].rows.map { it.second.id })
        assertEquals(listOf("mine"), s[1].rows.map { it.second.id })
    }
}
