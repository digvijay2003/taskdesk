package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.json
import dev.taskdesk.mobile.vault.Slug
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A vault's slug (the sealed box's AAD names it, so it must be the server's exactly): every case of
 *  web/vaultslug.cases.json, the same the server, the desktop app and the iPhone run. */
class VaultSlugTest {
    @Test
    fun sharedCases() {
        val file = json.parseToJsonElement(javaClass.classLoader!!.getResource("vaultslug.cases.json")!!.readText()).jsonObject
        val slugs = file["slugs"]!!.jsonArray
        assertTrue(slugs.size > 20)
        for (c in slugs) {
            val name = c.jsonObject["name"]!!.jsonPrimitive.content
            assertEquals(c.toString(), c.jsonObject["slug"]!!.jsonPrimitive.content, Slug.of(name))
        }
    }
}
