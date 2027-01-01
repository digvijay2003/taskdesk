package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/outbox.cases.json, the cases the web (outbox.test.ts) and the iPhone run too. */
class OutboxRulesTest {
    private fun str(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.contentOrNull
    private fun msg(o: JsonObject) = OutboxRules.Msg(str(o, "text")!!, str(o, "person"), o["after"]!!.jsonPrimitive.double)
    private fun event(o: JsonObject) = OutboxRules.Event(str(o, "kind")!!, str(o, "by"), str(o, "text"), o["at"]!!.jsonPrimitive.double, str(o, "person"))

    @Test
    fun cases() {
        val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("outbox.cases.json")!!.readText()).jsonObject
        assertEquals(OutboxRules.AUTO_RESEND_MS, file["autoResendMs"]!!.jsonPrimitive.long)
        val echo = file["echo"]!!.jsonArray.map { it.jsonObject }
        val settle = file["settle"]!!.jsonArray.map { it.jsonObject }
        val resend = file["resend"]!!.jsonArray.map { it.jsonObject }
        assertTrue(echo.isNotEmpty() && settle.isNotEmpty() && resend.isNotEmpty())
        for (c in echo) assertEquals(str(c, "name"), c["want"]!!.jsonPrimitive.boolean, OutboxRules.isEcho(msg(c["msg"]!!.jsonObject), event(c["event"]!!.jsonObject)))
        for (c in settle) assertEquals(
            str(c, "name"),
            c["want"]!!.jsonArray.map { it.jsonPrimitive.int },
            OutboxRules.stillKept(c["msgs"]!!.jsonArray.map { msg(it.jsonObject) }, c["events"]!!.jsonArray.map { event(it.jsonObject) }),
        )
        for (c in resend) {
            val m = c["msg"]!!.jsonObject
            val x = c["ctx"]!!.jsonObject
            val ctx = OutboxRules.Ctx(x["now"]!!.jsonPrimitive.long, x["online"]!!.jsonPrimitive.boolean, x["loadedSince"]!!.jsonPrimitive.boolean, x["triedSince"]!!.jsonPrimitive.boolean)
            assertEquals(str(c, "name"), c["want"]!!.jsonPrimitive.boolean, OutboxRules.resendNow(m["at"]!!.jsonPrimitive.long, OutboxRules.State.of(str(m, "state")!!), ctx))
        }
        // The order rule (#7396): my messages in a task by when Send was pressed, and which go or wait.
        fun mine(c: JsonObject) = c["msgs"]!!.jsonArray.map { it.jsonObject }.map {
            OutboxRules.Mine(it["pressed"]!!.jsonPrimitive.long, OutboxRules.State.of(str(it, "state")!!), it["overtaken"]?.jsonPrimitive?.boolean ?: false)
        }
        fun want(c: JsonObject) = c["want"]!!.jsonArray.map { it.jsonPrimitive.int }
        val order = file["order"]!!.jsonArray.map { it.jsonObject }
        val overtaken = file["overtaken"]!!.jsonArray.map { it.jsonObject }
        assertTrue(order.isNotEmpty() && overtaken.isNotEmpty())
        for (c in order) { val all = mine(c); assertEquals(str(c, "name"), want(c), all.indices.filter { all[it].state == OutboxRules.State.FAILED && !OutboxRules.newerWent(all[it], all) }) }
        for (c in overtaken) { val all = mine(c); val went = c["went"]!!.jsonPrimitive.long; assertEquals(str(c, "name"), want(c), all.indices.filter { OutboxRules.overtakenBy(all[it], went) }) }
        val reach = file["reach"]!!.jsonArray.map { it.jsonObject }
        assertTrue(reach.isNotEmpty())
        for (c in reach) assertEquals(str(c, "name"), c["want"]!!.jsonPrimitive.boolean, OutboxRules.reachesBack(c["after"]!!.jsonPrimitive.double, c["from"]?.jsonPrimitive?.doubleOrNull))
    }
}
