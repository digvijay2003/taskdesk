package dev.taskdesk.mobile.ui

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The reply box and a card's form (ComposerLink, CardTargetRule; web/cardtarget.test.ts, iPhone DockTests): a value
 *  typed for a field goes with the form, the message that waited in the box before the form came in never does. */
class CardTargetTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("cardtarget.cases.json")!!.readText()).jsonObject
    private fun list(k: String) = cases[k]!!.jsonArray.map { it.jsonObject }
    private fun JsonObject.s(k: String) = this[k]?.jsonPrimitive?.contentOrNull
    private fun target(e: JsonElement?): CardTarget? {
        if (e == null || e is JsonNull) return null
        val o = e.jsonObject
        return CardTarget("", o.s("card")!!, field = o["field"]?.jsonPrimitive?.intOrNull) { _, done -> done(true) }.also { it.had = o.s("had") }
    }

    /** The pure rules: every case of web/cardtarget.cases.json (the web and the iPhone run them too). */
    @Test
    fun sharedCases() {
        for (c in list("carry")) assertEquals(c.s("name"), c.s("had"), CardTargetRule.carriedHad(target(c["prev"]), target(c["target"])!!, c.s("box")!!))
        for (c in list("fieldText")) assertEquals(c.s("name"), c.s("text"), CardTargetRule.fieldText(target(c["target"]), c.s("box")!!))
        for (c in list("holdsMessage")) assertEquals(c.s("name"), c["holds"]!!.jsonPrimitive.boolean, CardTargetRule.holdsMessage(target(c["target"]), c.s("box")!!))
    }

    @Test
    fun formNeverTakesTheMessageThatWaitedInTheBox() {
        var box = "Also export March"
        var target: CardTarget? = null
        val link = ComposerLink(
            target = { target }, set = { target = it },
            takeDraft = { box.trim().also { box = "" } }, restoreDraft = {},
            point = { target = it }, peek = { box.trim() },
        )
        fun field(i: Int) = CardTarget("Field", "form:", field = i) { _, done -> done(true) }
        link.pointField(field(0), focus = false)
        assertNull(link.takeFieldDraft("form:"))
        // The next field keeps what the box held when the form came in.
        link.pointField(field(1), focus = true)
        assertTrue(link.holdsMessage())
        assertNull(link.takeFieldDraft("form:"))
        assertEquals("Also export March", box)
        // Typed for the field since: it is the field's value and leaves the box.
        box = " 553127 "
        assertEquals(1 to "553127", link.takeFieldDraft("form:"))
        assertEquals("", box)
    }
}
