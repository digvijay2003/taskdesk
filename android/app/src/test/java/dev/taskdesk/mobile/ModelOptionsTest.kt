package dev.taskdesk.mobile

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/modeloptions.cases.json (the test resources include web/), the cases web/modeloptions.test.ts and
 *  ios/DreamshiftTests/ModelOptionsTests.swift run too. */
class ModelOptionsTest {
    @Serializable data class Current(val set: String, val id: String, val traits: Map<String, JsonPrimitive>? = null, val out: JsonPrimitive)
    @Serializable data class Valid(val set: String, val traits: Map<String, JsonPrimitive>? = null, val out: Map<String, JsonPrimitive>)
    @Serializable data class Next(val set: String, val traits: Map<String, JsonPrimitive>? = null, val id: String, val value: JsonPrimitive, val out: Map<String, JsonPrimitive>)
    @Serializable data class Reasoning(val set: String, val id: String? = null)
    @Serializable data class Detail(val set: String, val traits: Map<String, JsonPrimitive>? = null, val out: String)
    @Serializable data class Cases(
        val sets: Map<String, List<ModelOptions.Descriptor>>,
        val current: List<Current>,
        val valid: List<Valid>,
        val next: List<Next>,
        val reasoning: List<Reasoning>,
        val detail: List<Detail>,
    )

    private val c = Json { ignoreUnknownKeys = true }.decodeFromString(Cases.serializer(), javaClass.classLoader!!.getResource("modeloptions.cases.json")!!.readText())

    @Test
    fun cases() {
        assertTrue(c.current.size > 50)
        for (x in c.current) assertEquals("${x.set} ${x.id} ${x.traits}", x.out, ModelOptions.current(c.sets.getValue(x.set).first { it.id == x.id }, x.traits))
        for (x in c.valid) assertEquals("${x.set} ${x.traits}", x.out, ModelOptions.valid(c.sets.getValue(x.set), x.traits))
        for (x in c.next) assertEquals("${x.set} ${x.id}=${x.value}", x.out, ModelOptions.next(c.sets.getValue(x.set), x.traits, x.id, x.value))
        for (x in c.reasoning) assertEquals(x.set, x.id, ModelOptions.reasoning(c.sets.getValue(x.set))?.id)
        for (x in c.detail) assertEquals("${x.set} ${x.traits}", x.out, ModelOptions.detail(c.sets.getValue(x.set), x.traits))
    }
}
