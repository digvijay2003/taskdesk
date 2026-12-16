package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** One interface for every app: InterfaceActions.kt against web/interface.actions.json (the test resources include
 *  web/), the same file web/interfaceactions.test.ts checks in the code of all three apps and the iPhone's
 *  InterfaceActionsTests checks there. Android's list must hold exactly the actions whose `on` names "android". */
class InterfaceActionsTest {
    private val actions = Json.parseToJsonElement(javaClass.classLoader!!.getResource("interface.actions.json")!!.readText())
        .jsonObject["actions"]!!.jsonArray.map { it.jsonObject }

    @Test
    fun androidHasExactlyTheActionsTheFileNames() {
        val all = actions.map { it["id"]!!.jsonPrimitive.content }.toSet()
        val want = actions.filter { a -> a["on"]!!.jsonArray.any { it.jsonPrimitive.content == "android" } }
            .map { it["id"]!!.jsonPrimitive.content }.toSet()
        assertEquals("ids in InterfaceActions.kt that the file does not know", emptyList<String>(), (InterfaceActions.ids - all).sorted())
        assertEquals("on android in the file, missing in InterfaceActions.kt", emptyList<String>(), (want - InterfaceActions.ids).sorted())
        assertEquals("in InterfaceActions.kt, but the file's on has no android", emptyList<String>(), (InterfaceActions.ids - want).sorted())
    }
}
