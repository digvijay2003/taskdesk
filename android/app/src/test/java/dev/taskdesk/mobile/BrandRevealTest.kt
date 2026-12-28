package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Shared v0.6.0 rebrand reveal state machine cases (web/brand.cases.json, web/brand.test.ts, iOS BrandRevealTests). */
class BrandRevealTest {
    @Test
    fun sharedCases() {
        val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("brand.cases.json")!!.readText()).jsonObject
        val cases = file["cases"]!!.jsonArray
        assertTrue(cases.size >= 6)
        for (c in cases.map { it.jsonObject }) {
            val name = c["name"]!!.jsonPrimitive.content
            val existingUser = c["existingUser"]!!.jsonPrimitive.boolean
            val revealed = c["revealed"]!!.jsonPrimitive.boolean
            val ovRaw = c["override"]?.let { if (it.jsonPrimitive.isString) it.jsonPrimitive.content else null }
            val wantBrand = if (c["brand"]!!.jsonPrimitive.content == "taskdesk") Brand.TASKDESK else Brand.DREAMSHIFT
            val wantReveal = c["showReveal"]!!.jsonPrimitive.boolean
            val got = BrandRules.decide(existingUser, revealed, BrandRules.parseOverride(ovRaw))
            assertEquals(name, BrandDecision(wantBrand, wantReveal), got)
        }
    }

    @Test
    fun parseOverride() {
        assertEquals(BrandOverride.REVEAL, BrandRules.parseOverride("reveal"))
        assertEquals(BrandOverride.TASKDESK, BrandRules.parseOverride(" TASKDESK "))
        assertEquals(BrandOverride.DREAMSHIFT, BrandRules.parseOverride("Dreamshift"))
        assertNull(BrandRules.parseOverride("other"))
        assertNull(BrandRules.parseOverride(null))
    }
}
