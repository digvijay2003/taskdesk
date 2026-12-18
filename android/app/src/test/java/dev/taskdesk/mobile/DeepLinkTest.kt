package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/deeplink.cases.json (web/deeplink.test.ts, electron/deeplink.test.cjs and the iPhone's DeepLinkTests run them too). */
class DeepLinkTest {
    @Test
    fun cases() {
        val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("deeplink.cases.json")!!.readText()).jsonObject
        val cases = file["cases"]!!.jsonArray
        assertTrue(cases.size >= 5)
        for (c in cases.map { it.jsonObject }) {
            val name = c["name"]!!.jsonPrimitive.content
            assertEquals(name, c["want"]!!.jsonPrimitive.content, DeepLink.canonical(c["url"]!!.jsonPrimitive.content))
        }
    }

    /** The handlers take a `dreamshift://` link like its `taskdesk://` form; links the app makes stay `taskdesk://`. */
    @Test
    fun handlers() {
        assertEquals("  taskdesk://join?key=k1", DeepLink.canonical("  dreamshift://join?key=k1"))
        val join = "dreamshift://join?control=https%3A%2F%2Fmesh.example.com&target=taskdesk%3A80&key=abc123def456" // gitleaks:allow (made-up test values)
        assertNotNull(Pairing.parseJoin(join))
        assertEquals("mesh.example.com (Dreamshift network)", Pairing.offer(join))
        assertTrue(Pairing.isOldCode("DreamShift://pair?host=100.64.0.7&token=t"))
        assertEquals("taskdesk://netshare/abc123", previewAddress("dreamshift://netshare/abc123"))
        assertTrue(DeepLink.mentions("dreamshift://join?key=k1"))
        assertTrue(DeepLink.mentions("taskdesk://join?key=k1"))
        assertFalse(DeepLink.mentions("192.0.2.10"))
        assertEquals("taskdesk://netshare/0123456789abcdef", NetLinks.shareLink("0123456789abcdef"))
    }
}
