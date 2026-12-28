package dev.taskdesk.mobile

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/modelpicker.cases.json (the test resources include web/), the cases web/modelpicker.test.ts and
 *  ios/DreamshiftTests/ModelRowsTests.swift run too. */
class ModelRowsTest {
    @Serializable data class Input(
        val models: List<ModelRows.Model>,
        val providers: List<ModelRows.Provider>,
        val favs: List<ModelRows.Pick>,
        val recents: List<ModelRows.Pick>,
        val tab: String,
        val q: String,
        val open: List<String>,
        val auto: Boolean,
        val current: ModelRows.Pick,
    )
    @Serializable data class RowCase(val name: String, val input: Input, val rows: List<ModelRows.Row>)
    @Serializable data class TabInput(val providers: List<ModelRows.Provider>, val favs: List<ModelRows.Pick>, val recents: List<ModelRows.Pick> = emptyList(), val current: ModelRows.Pick, val auto: Boolean = false)
    @Serializable data class TabCase(val name: String, val input: TabInput, val tab: String)
    @Serializable data class Tags(val input: List<ModelRows.Provider>, val tags: Map<String, String>)
    @Serializable data class Cases(val rows: List<RowCase>, val initialTab: List<TabCase>, val kindTags: Tags)

    private val cases = Json { ignoreUnknownKeys = true }.decodeFromString(Cases.serializer(), javaClass.classLoader!!.getResource("modelpicker.cases.json")!!.readText())

    @Test
    fun rowCases() {
        assertTrue(cases.rows.size >= 13)
        for (c in cases.rows) {
            val i = c.input
            val got = ModelRows.rows(i.models, i.providers, i.favs, i.recents, i.tab, i.q, i.open.toSet(), i.auto, i.current)
            assertEquals(c.name, c.rows.map { it.norm() }, got.map { it.norm() })
        }
    }

    @Test
    fun initialTabCases() {
        for (c in cases.initialTab) {
            val i = c.input
            assertEquals(c.name, c.tab, ModelRows.initialTab(i.providers, i.favs, i.recents, i.current, auto = i.auto))
        }
    }

    @Test
    fun kindTags() = assertEquals(cases.kindTags.tags, ModelRows.kindTags(cases.kindTags.input))

    @Test
    fun recentsNewestFirstWithoutAutomatic() {
        val a = ModelRows.Pick("claude", "opus")
        val b = ModelRows.Pick("codex", "gpt-5.5")
        var l = ModelRows.nextRecents(emptyList(), a)
        l = ModelRows.nextRecents(l, ModelRows.Pick("auto", "auto"))
        l = ModelRows.nextRecents(l, b)
        l = ModelRows.nextRecents(l, a)
        assertEquals(listOf(a, b), l)
    }
}
