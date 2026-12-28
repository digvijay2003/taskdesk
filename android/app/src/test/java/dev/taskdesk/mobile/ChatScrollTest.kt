package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** Every case of web/chatscroll.cases.json (the test resources include web/), the cases web/chatscroll.test.ts and
 *  ios/DreamshiftTests/ChatScrollTests.swift run too. */
class ChatScrollTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("chatscroll.cases.json")!!.readText()).jsonObject

    @Test
    fun atBottomCases() {
        for (c in cases["atBottom"]!!.jsonArray) {
            val o = c.jsonObject
            val got = ChatScroll.atBottom(o["scrollHeight"]!!.jsonPrimitive.double, o["scrollTop"]!!.jsonPrimitive.double, o["clientHeight"]!!.jsonPrimitive.double)
            assertEquals(o["name"]!!.jsonPrimitive.content, o["want"]!!.jsonPrimitive.boolean, got)
        }
    }

    @Test
    fun newSinceCases() {
        for (c in cases["newSince"]!!.jsonArray) {
            val o = c.jsonObject
            val rows = o["events"]!!.jsonArray.map { e -> e.jsonObject["kind"]!!.jsonPrimitive.content to (e.jsonObject["hidden"] != null) }
            val seen = o["seen"].let { if (it == null || it is JsonNull) null else it.jsonPrimitive.int }
            assertEquals(o["name"]!!.jsonPrimitive.content, o["want"]!!.jsonPrimitive.int, ChatScroll.newSince(rows, seen))
        }
    }

    @Test
    fun showsJumpDownCases() {
        for (c in cases["showsJumpDown"]!!.jsonArray) {
            val o = c.jsonObject
            assertEquals(o["name"]!!.jsonPrimitive.content, o["want"]!!.jsonPrimitive.boolean, ChatScroll.showsJumpDown(o["atEnd"]!!.jsonPrimitive.boolean, o["newCount"]!!.jsonPrimitive.int))
        }
    }

    @Test
    fun cardTopCases() {
        for (c in cases["cardTop"]!!.jsonArray) {
            val o = c.jsonObject
            val want = o["want"].let { if (it == null || it is JsonNull) null else it.jsonPrimitive.double }
            assertEquals(o["name"]!!.jsonPrimitive.content, want, ChatScroll.cardTop(o["offsetTop"]!!.jsonPrimitive.double, o["height"]!!.jsonPrimitive.double, o["clientHeight"]!!.jsonPrimitive.double))
        }
    }
}
