package dev.taskdesk.mobile.setup

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The setup wizard's API key screen (S3): every case of web/keystep.cases.json (the test resources include web/), the
 *  same cases web/keystep.test.ts and ios/DreamshiftTests/KeyStepTests.swift run. */
class KeyStepTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("keystep.cases.json")!!.readText()).jsonObject

    private fun view(o: JsonObject): JsonObject? = o["view"]?.takeIf { it !is JsonNull } as? JsonObject

    @Test
    fun takenCases() {
        val list = cases["taken"]!!.jsonArray
        assertTrue(list.size >= 8)
        for (c in list) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            assertEquals(name, o["taken"]!!.jsonPrimitive.booleanOrNull, KeyStep.taken(view(o), o["leftPlan"]!!.jsonPrimitive.booleanOrNull == true))
        }
    }

    @Test
    fun startCases() {
        val list = cases["start"]!!.jsonArray
        assertTrue(list.size >= 9)
        for (c in list) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val who = o["who"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.contentOrNull
            assertEquals(name, o["start"]!!.jsonPrimitive.booleanOrNull, KeyStep.start(view(o), who, o["known"]!!.jsonPrimitive.booleanOrNull == true))
        }
    }
}
