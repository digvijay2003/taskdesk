package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class EnvMapTest {
    private fun JsonObject.number(name: String) = getValue(name).jsonPrimitive.double

    private fun fixtures(): JsonObject {
        val resource = requireNotNull(javaClass.classLoader?.getResource("envmap.cases.json"))
        return Json.parseToJsonElement(resource.readText()).jsonObject
    }

    @Test
    fun cardLayoutMatchesWeb() {
        for (entry in fixtures().getValue("scenarios").jsonArray) {
            val scenario = entry.jsonObject
            val devices = scenario.getValue("devices").jsonArray.map { device ->
                val d = device.jsonObject
                EnvMap.EnvDevice(
                    id = d.getValue("id").jsonPrimitive.content,
                    name = d.getValue("name").jsonPrimitive.content,
                    kind = d.getValue("kind").jsonPrimitive.content,
                    state = d.getValue("state").jsonPrimitive.content,
                    me = d.getValue("me").jsonPrimitive.boolean,
                    where = d.getValue("where").jsonPrimitive.content,
                )
            }
            for ((variant, wide) in listOf("narrow" to false, "wide" to true)) {
                val expected = scenario.getValue(variant).jsonObject
                val layout = EnvMap.layoutMap(devices, wide)
                assertEquals(expected.number("w"), layout.w, 1e-6)
                assertEquals(expected.number("h"), layout.h, 1e-6)
                assertEquals(expected.number("cardW"), layout.cardW, 1e-6)
                assertEquals(expected.getValue("nodes").jsonObject.mapValues { (_, value) ->
                    val point = value.jsonObject
                    EnvMap.Pt(point.number("x"), point.number("y"))
                }, layout.nodes)
                assertEquals(expected.getValue("pills").jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content },
                    layout.pills.map { it.id })
            }
        }
    }

    @Test
    fun fitsTheInlineMapAndFullSizeView() {
        val cases = fixtures()
        for (entry in cases.getValue("fit").jsonArray) {
            val test = entry.jsonObject
            val view = test.getValue("view").jsonObject
            val world = test.getValue("world").jsonObject
            val want = test.getValue("want").jsonObject
            val fit = EnvMap.fitView(
                view.number("w"), view.number("h"), world.number("w"), world.number("h"),
                full = test.getValue("full").jsonPrimitive.boolean,
            )
            assertEquals(want.number("s"), fit.s, 1e-6)
            assertEquals(want.number("x"), fit.x, 1e-6)
            assertEquals(want.number("y"), fit.y, 1e-6)
            assertEquals(want.number("h"), fit.h, 1e-6)
        }
    }
}
