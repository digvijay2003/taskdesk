package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Whether a host is this device (ThisMachine.kt): every `thisMachine` case of web/localaddr.cases.json, the same
 *  cases kit/test/localaddr.test.mjs and the iPhone's ThisMachineTests run. */
class ThisMachineTest {
    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("localaddr.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["thisMachine"]!!.jsonArray
        assertTrue(cases.size >= 20)
        for (c in cases) {
            val o = c.jsonObject
            val host = o["host"]!!.jsonPrimitive.content
            assertEquals(host, o["is"]!!.jsonPrimitive.boolean, ThisMachine.host(host))
        }
    }
}
