package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.json
import dev.taskdesk.mobile.vault.Approve
import dev.taskdesk.mobile.vault.Shown
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * What an approval shows is drawn from the text the phone signs (docs/logins.md): every case of server/shown.cases.json,
 * made by the server's own code (scripts/shown-cases.ts) and read by the iPhone's ShownTests too, so Android's lines are
 * the server's, the Mac's and the iPhone's (vault slugs: VaultSlugTest).
 */
class ShownTest {
    private val cases by lazy { json.parseToJsonElement(File("../../server/shown.cases.json").readText()).jsonObject }

    @Test
    fun changeLines() {
        val changes = cases["changes"]!!.jsonArray
        assertTrue(changes.size > 5)
        for (c in changes) {
            val text = c.jsonObject["text"]!!.jsonPrimitive.content
            val want = c.jsonObject["lines"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(text, want, Approve.changeLines(json.decodeFromString(Shown.serializer(), text)))
        }
    }
}
