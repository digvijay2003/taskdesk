package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** What counts as a mail address: every case of web/mailaddr.cases.json (the test resources include web/), the cases
 *  web/mailaddr.test.ts and ios/DreamshiftTests/MailAddressTests.swift run too. */
class MailAddressTest {
    @Test
    fun cases() {
        val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("mailaddr.cases.json")!!.readText()).jsonObject
        for (c in cases["email"]!!.jsonArray) {
            val o = c.jsonObject
            assertEquals(o["name"]!!.jsonPrimitive.content, o["ok"]!!.jsonPrimitive.boolean, MailAddress.isEmail(o["text"]!!.jsonPrimitive.content))
        }
    }
}
