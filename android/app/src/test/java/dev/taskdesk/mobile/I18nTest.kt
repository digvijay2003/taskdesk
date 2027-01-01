package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The app's translations (I18n.kt): each language from assets/i18n/<lang>-*.json, English fallback, {marks}, ## contexts. */
class I18nTest {
    private val de = mapOf("Settings" to "Einstellungen", "Hi {name}" to "Hallo {name}", "Archive##verb" to "Archivieren")

    @Test fun translates() {
        assertEquals("Einstellungen", translate(Lang.DE, "Settings", de))
        assertEquals("Settings", translate(Lang.EN, "Settings", de))
        assertEquals("Not in the list", translate(Lang.DE, "Not in the list", de))
        assertEquals("Hallo Alice", translate(Lang.DE, "Hi {name}", de, "name" to "Alice"))
        assertEquals("Hi Alice", translate(Lang.EN, "Hi {name}", de, "name" to "Alice"))
        assertEquals("Archive", translate(Lang.EN, "Archive##verb", de))
        assertEquals("Archivieren", translate(Lang.DE, "Archive##verb", de))
        assertEquals("Unknown", translate(Lang.DE, "Unknown##x", de))
    }

    /** Every language of shared/i18n/languages.json (a test resource here, an asset in the app) has dictionary files that
     *  parse, translate, and its locale; German stays German. */
    @Test fun everyLanguageOfTheListHasItsDictionaries() {
        val dir = listOf(File("src/main/assets/i18n"), File("app/src/main/assets/i18n")).first { it.isDirectory }
        val others = I18n.languages.filter { it.code != "en" }
        assertTrue("the list reads, with English and more", I18n.languages.any { it.code == "en" } && others.isNotEmpty())
        for (l in others) {
            val dict = dir.listFiles { f -> f.name.startsWith("${l.code}-") && f.name.endsWith(".json") }!!.flatMap { I18n.parse(it.readText()).entries }.associate { it.key to it.value }
            assertTrue("${l.code}: Settings", dict["Settings"].orEmpty().isNotBlank())
            assertEquals(dict["Settings"], translate(Lang(l.code), "Settings", dict))
            assertEquals(Lang(l.code), I18n.langOf(l.code))
            assertEquals(java.util.Locale.forLanguageTag(l.locale), I18n.localeOf(Lang(l.code)))
        }
        assertEquals("Einstellungen", translate(Lang.DE, "Settings", mapOf("Settings" to "Einstellungen")))
        assertEquals(Lang.EN, I18n.langOf("xx"))
        assertEquals(java.util.Locale.UK, I18n.localeOf(Lang.EN))
    }

    /** A count's text (plural): every case of web/plural.cases.json (a test resource from web/), the same cases
     *  web/i18n.test.ts and the iPhone's I18nTests run. */
    @Test fun pluralCases() {
        val text = javaClass.classLoader!!.getResource("plural.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 5)
        for (c in cases) {
            val o = c.jsonObject
            fun s(k: String) = o[k]!!.jsonPrimitive.content
            val vars = o["vars"]?.jsonObject?.map { (k, v) -> k to v.jsonPrimitive.content }.orEmpty()
            assertEquals(s("name"), s("want"), plural(s("one"), s("other"), o["n"]!!.jsonPrimitive.long, *vars.toTypedArray()))
        }
    }
}
