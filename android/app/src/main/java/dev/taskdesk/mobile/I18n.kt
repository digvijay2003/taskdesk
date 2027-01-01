package dev.taskdesk.mobile

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// The app's language, the same per-person setting the web uses (`language` in /api/me, web/i18n.ts): one of the UI
// languages of shared/i18n/languages.json, the one list every app reads (.claude/rules/ui-languages.md).
// English text is the key; each language lives in assets/i18n/<lang>-*.json (one file per area, merged at start).
// Call tr("Settings") for every text a person reads; tr("Hi {name}", "name" to n) fills {marks}.
// A key may carry a context after "##" when one English word needs two translations: tr("Archive##verb").
// scripts/i18n-phone-scan.mjs lists text that does not go through tr(); web/i18n-phone.test.ts runs it.
// tr() reads Compose state, so a language change draws every screen again.

/** A UI language by its code; what it is (its own name, locale, fallback) comes from the list, [I18n.languages]. */
data class Lang(val code: String) {
    /** Its own name ("Deutsch"), as the language pickers show it. */
    val native: String get() = I18n.entryOf(this)?.native ?: code

    companion object {
        val EN = Lang("en")
        val DE = Lang("de")
    }
}

/** One language of shared/i18n/languages.json. */
data class Language(val code: String, val native: String, val locale: String, val script: String, val fallback: String?)

object I18n {
    private const val KEY = "taskdesk-lang"
    var lang by mutableStateOf(Lang.EN)
        private set
    var dicts: Map<Lang, Map<String, String>> = emptyMap()
        private set
    val german: Map<String, String> get() = dicts[Lang.DE].orEmpty()

    /**
     * Where shared/i18n/languages.json comes from: the app's assets (the build copies the one file there,
     * app/build.gradle.kts `demoAssets`; [init] points here), else the class path (unit tests have shared/i18n as a
     * test resource folder), as Demo.kt reads demo.json.
     */
    @Volatile private var listSource: () -> String? = { I18n::class.java.classLoader?.getResourceAsStream("languages.json")?.use { it.bufferedReader().readText() } }
    @Volatile private var list: List<Language>? = null

    /** The UI languages, in the order the language picker shows them; empty (logged) when the list does not read. */
    val languages: List<Language>
        get() = list ?: runCatching { parseLanguages(listSource() ?: error("no languages.json")) }
            .onFailure { runCatching { android.util.Log.w("I18n", "No language list: ${it.message}") } }.getOrDefault(emptyList()).also { list = it }

    /** The list's file: {"languages": [{"code": "de", "native": "Deutsch", …}, …]}. */
    fun parseLanguages(text: String): List<Language> =
        (Json.parseToJsonElement(text) as JsonObject)["languages"]!!.jsonArray.map { e ->
            val o = e.jsonObject
            Language(o["code"]!!.jsonPrimitive.content, o["native"]!!.jsonPrimitive.content, o["locale"]!!.jsonPrimitive.content, o["script"]!!.jsonPrimitive.content, o["fallback"]?.jsonPrimitive?.contentOrNull)
        }

    fun entryOf(lang: Lang): Language? = languages.firstOrNull { it.code == lang.code }

    /** At start: the language list, the saved language and every assets/i18n/<lang>-*.json. */
    fun init(ctx: Context) {
        val app = ctx.applicationContext
        listSource = { app.assets.open("languages.json").use { it.bufferedReader().readText() } }
        list = null
        val prefs = ctx.getSharedPreferences("i18n", Context.MODE_PRIVATE)
        lang = langOf(prefs.getString(KEY, null))
        val all = ctx.assets.list("i18n").orEmpty()
        fun own(code: String): Map<String, String> =
            all.filter { it.startsWith("$code-") && it.endsWith(".json") }
                .fold(mutableMapOf()) { acc, f -> acc.apply { putAll(parse(ctx.assets.open("i18n/$f").bufferedReader().use { it.readText() })) } }
        // A text a language lacks comes from its fallback (the list's `fallback`), then English, the key.
        fun load(code: String, seen: Set<String> = emptySet()): Map<String, String> {
            val fallback = languages.firstOrNull { it.code == code }?.fallback
            val under = if (fallback == null || fallback == "en" || fallback in seen) emptyMap() else load(fallback, seen + code)
            return under + own(code)
        }
        dicts = languages.filter { it.code != "en" }.associate { Lang(it.code) to load(it.code) }
    }

    /** The language from the server (/api/me) or the person's pick in Settings › App › Language. */
    fun set(ctx: Context, code: String?) {
        val next = langOf(code)
        ctx.getSharedPreferences("i18n", Context.MODE_PRIVATE).edit().putString(KEY, next.code).apply()
        if (next != lang) lang = next
    }

    /** A language of the list, else English. */
    fun langOf(code: String?): Lang = languages.firstOrNull { it.code == code }?.let { Lang(it.code) } ?: Lang.EN

    /** One dictionary file: {"English": "Translation", …}. */
    fun parse(text: String): Map<String, String> =
        (Json.parseToJsonElement(text) as JsonObject).mapValues { it.value.jsonPrimitive.content }

    /** The locale for dates and numbers in the app's language. */
    val locale: java.util.Locale get() = localeOf(lang)

    /** The locale for dates and numbers in `lang` (DateText takes the language for its tests): the list's `locale`. */
    fun localeOf(lang: Lang): java.util.Locale = java.util.Locale.forLanguageTag(entryOf(lang)?.locale ?: lang.code)
}

/** The English part of a key ("Archive##verb" → "Archive"). */
fun englishOf(key: String): String = key.substringBefore("##")

/** Pure: the text of `key` in `lang` with its {marks} filled (tested in I18nTest). */
fun translate(lang: Lang, key: String, dict: Map<String, String>, vararg vars: Pair<String, Any?>): String {
    var text = if (lang != Lang.EN) dict[key] ?: englishOf(key) else englishOf(key)
    for ((k, v) in vars) text = text.replace("{$k}", v.toString())
    return text
}

/** The text of `key` in the app's language, with its {marks} filled. */
fun tr(key: String, vararg vars: Pair<String, Any?>): String = translate(I18n.lang, key, I18n.dicts[I18n.lang].orEmpty(), *vars)

/** A count in words: `one` for exactly 1, else `other`, both keys for tr() with {n} filled ("1 login" / "{n} logins").
 *  Every count goes through it instead of an `== 1` branch, so no text says "1 logins" (iPhone: plural() in I18n.swift;
 *  scripts/i18n-phone-scan.mjs reads both keys). */
fun plural(one: String, other: String, n: Number, vararg vars: Pair<String, Any?>): String =
    tr(if (n.toDouble() == 1.0) one else other, "n" to n, *vars)
