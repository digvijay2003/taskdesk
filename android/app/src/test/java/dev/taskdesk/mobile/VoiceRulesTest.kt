package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Me
import dev.taskdesk.mobile.api.VoiceMeta
import dev.taskdesk.mobile.api.json
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/voicebubble.cases.json (the test resources include web/), the cases web/voice.test.ts and
 *  ios/DreamshiftTests/VoiceBubbleTests.swift run too. */
class VoiceRulesTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("voicebubble.cases.json")!!.readText()).jsonObject

    @Test
    fun bubbleCases() {
        val list = cases["bubble"]!!.jsonArray
        assertTrue(list.size >= 8)
        for (c in list) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val v = o["voice"]!!.jsonObject
            val meta = VoiceMeta(state = v["state"]!!.jsonPrimitive.content, id = v["id"]!!.jsonPrimitive.content, error = v["error"]?.jsonPrimitive?.content)
            val look = VoiceRules.look(meta)
            assertEquals(name, o["note"]!!.jsonPrimitive.content, look.note.name.lowercase())
            val want = o["action"]
            assertEquals(name, if (want == null || want is JsonNull) null else want.jsonPrimitive.content, look.action?.name?.lowercase())
        }
    }

    @Test
    fun noIdMeansNoButton() {
        assertEquals(null, VoiceRules.look(VoiceMeta(state = "pending", id = null)).action)
    }

    /** The mic (Me.micShown): an older server sends neither `voice` nor `caps.dictation`, so it shows as before. */
    @Test
    fun micShowsForAnOlderServer() {
        fun me(s: String) = json.decodeFromString(Me.serializer(), s)
        assertTrue(me("""{"person":"alice"}""").micShown)
        assertTrue(me("""{"voice":true,"caps":{}}""").micShown)
        assertFalse(me("""{"voice":false}""").micShown)
        assertFalse(me("""{"caps":{"dictation":false}}""").micShown)
    }
}
