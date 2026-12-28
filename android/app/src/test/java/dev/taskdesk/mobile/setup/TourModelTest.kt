package dev.taskdesk.mobile.setup

import dev.taskdesk.mobile.api.CatalogEntry
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** TourModel.kt against web/tourmodel.cases.json (the test resources include web/): the same cases web/tourmodel.test.ts
 *  and the iPhone's TourModelTests run. */
class TourModelTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val spec = Json.parseToJsonElement(javaClass.classLoader!!.getResource("tourmodel.cases.json")!!.readText()).jsonObject
    private fun entry(o: JsonObject): CatalogEntry = json.decodeFromJsonElement(CatalogEntry.serializer(), o)
    private fun strings(o: JsonObject, k: String) = o[k]!!.jsonArray.map { it.jsonPrimitive.content }

    @Test
    fun choices() {
        val all = spec["choices"]!!.jsonArray.map { it.jsonObject }
        assertTrue(all.size > 2)
        for (c in all) {
            val name = c["name"]!!.jsonPrimitive.content
            val got = TourModel.choices(c["entries"]!!.jsonArray.map { entry(it.jsonObject) })
            assertEquals(name, strings(c, "plan"), got.plan.map { it.entryId })
            assertEquals(name, strings(c, "pay"), got.pay.map { it.entryId })
            val parts = c["agents"]!!.jsonArray.map { it.jsonObject }
            assertEquals(name, parts.map { it["open"]!!.jsonPrimitive.boolean }, got.agents.map { it.open })
            assertEquals(name, parts.map { strings(it, "vendors") }, got.agents.map { it.vendors })
            assertEquals(name, parts.map { strings(it, "ids") }, got.agents.map { p -> p.entries.map { it.entryId } })
            assertEquals(name, c["agentCount"]!!.jsonPrimitive.int, got.agentCount)
        }
    }

    @Test
    fun go() {
        val all = spec["go"]!!.jsonArray.map { it.jsonObject }
        assertTrue(all.isNotEmpty())
        for (c in all) {
            val e = entry(c["entry"]!!.jsonObject)
            val want = if (c["kind"]!!.jsonPrimitive.content == "signin") TourModel.Go.Signin(c["name"]!!.jsonPrimitive.content) else TourModel.Go.Continue
            assertEquals(e.entryId, want, TourModel.go(e.kind, e.agent, e.label))
        }
    }
}
