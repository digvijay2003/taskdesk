package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Every case of web/projects.cases.json (the test resources include web/: app/build.gradle.kts), the cases
 * web/projects.test.ts and the iPhone's ProjectsTests run too.
 */
class ProjectsTest {
    private data class C(override val id: String, override val sideOf: String?) : ProjectChat
    private data class S(val id: String, val status: String, val updatedAt: Double)

    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("projects.cases.json")!!.readText()).jsonObject
    private fun ids(a: kotlinx.serialization.json.JsonElement) = a.jsonArray.map { it.jsonPrimitive.content }

    @Test
    fun sections() {
        val list = cases["sections"]!!.jsonArray
        assertTrue(list.size >= 5)
        for (c in list) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val chats = o["chats"]!!.jsonArray.map { val x = it.jsonObject; C(x["id"]!!.jsonPrimitive.content, x["sideOf"]?.jsonPrimitive?.contentOrNull) }
            val info = (o["info"] as? JsonObject)?.let { dev.taskdesk.mobile.api.json.decodeFromJsonElement(ProjectsInfo.serializer(), it) }
            val got = Projects.projectSections(chats, info, ids(o["folded"]!!), o["showEmpty"]!!.jsonPrimitive.boolean)
            val want = o["expect"]!!.jsonArray.map {
                val x = it.jsonObject
                ProjectSection(x["projectId"]?.takeIf { e -> e != JsonNull }?.jsonPrimitive?.content, x["name"]?.takeIf { e -> e != JsonNull }?.jsonPrimitive?.content,
                    x["count"]!!.jsonPrimitive.int, ids(x["ids"]!!))
            }
            assertEquals(name, want, got)
        }
    }

    @Test
    fun split() {
        for (c in cases["split"]!!.jsonArray) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val chats = o["chats"]!!.jsonArray.map { val x = it.jsonObject; S(x["id"]!!.jsonPrimitive.content, x["status"]!!.jsonPrimitive.content, x["updatedAt"]!!.jsonPrimitive.double) }
            val (active, archived) = Projects.projectChatSplit(chats, { it.status }, { it.updatedAt })
            val e = o["expect"]!!.jsonObject
            assertEquals(name, ids(e["active"]!!), active.map { it.id })
            assertEquals(name, ids(e["archived"]!!), archived.map { it.id })
        }
    }

    @Test
    fun showsProjects() {
        assertEquals(false, Projects.showsProjects(null))
        assertEquals(false, Projects.showsProjects(ProjectsInfo("folders")))
        assertEquals(false, Projects.showsProjects(ProjectsInfo("groups", listOf(Project("p1", "Launch")))))
        assertEquals(true, Projects.showsProjects(ProjectsInfo("folders", listOf(Project("p1", "Launch")))))
    }
}
