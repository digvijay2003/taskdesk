package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Every case of web/cardparts.cases.json (made for web/cardparts.ts; the web and the iPhone run them too). */
class CardPartsTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("cardparts.cases.json")!!.readText()).jsonObject
    private fun list(k: String) = cases[k]!!.jsonArray.map { it.jsonObject }
    private fun JsonObject.s(k: String) = this[k]?.jsonPrimitive?.contentOrNull

    @Test fun links() {
        for (c in list("links")) {
            val got = CardParts.linkLine(c.s("src")!!)
            val url = c.s("url")
            if (url == null) assertNull(c.s("name"), got) else assertEquals(c.s("name"), CardParts.LinkLine(url, c.s("label").orEmpty()), got)
        }
    }

    @Test fun placesAndSites() {
        for (c in list("places")) assertEquals(c.s("url"), c.s("place"), CardParts.linkPlace(c.s("url")!!))
        for (c in list("sites")) assertEquals(c.s("url"), c.s("site"), CardParts.siteOf(c.s("url")!!))
    }

    @Test fun callouts() {
        for (c in list("callouts")) {
            val got = CardParts.calloutOf(c.s("text")!!)
            val kind = c.s("kind")
            if (kind == null) assertNull(c.s("name"), got) else assertEquals(c.s("name"), kind to c.s("rest").orEmpty(), got)
        }
    }

    @Test fun fields() {
        for (c in list("fields")) {
            val labels = c["fields"]!!.jsonArray.map { it.jsonPrimitive.content }
            val values = c["values"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c.s("name"), c.s("reply"), CardParts.fieldsReply(labels, values))
        }
    }

    @Test fun rowUrls() {
        for (c in list("rowUrls")) {
            val expected = c["urls"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c.s("name"), expected, CardParts.linkRowUrls(c.s("text")!!).sorted())
        }
    }

    @Test fun quoteCopy() {
        for (c in list("quoteCopy")) assertEquals(c.s("name"), c.s("copy"), CardParts.quoteCopy(c.s("md")!!))
    }

    @Test fun quoteSources() {
        for (c in list("quoteSources")) {
            val want = c["sources"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c.s("name"), want, CardParts.quoteSources(c.s("md")!!))
        }
    }

    @Test fun dictationAppendsToAField() {
        assertEquals("hello", CardParts.appendSaid("", " hello "))
        assertEquals("hello", CardParts.appendSaid("   ", "hello"))
        assertEquals("one two", CardParts.appendSaid("one  ", " two"))
    }
}
