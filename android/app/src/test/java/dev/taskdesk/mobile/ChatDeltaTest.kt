package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.ChatPage
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The open chat's poll asks only for what changed (`since`): every case of web/chatdelta.cases.json (the test
 *  resources include web/), the cases the web (web/chatload.test.ts) and the iPhone's ChatDeltaTests run too. Rows are
 *  written "id/text". */
class ChatDeltaTest {
    private val json = dev.taskdesk.mobile.api.json
    private val file = json.parseToJsonElement(javaClass.classLoader!!.getResource("chatdelta.cases.json")!!.readText()).jsonObject
    private val evs = ListSerializer(ChatEvent.serializer())

    @Test
    fun everyCase() {
        val cases = file["cases"]!!.jsonArray
        assertTrue(cases.size >= 11)
        for (c in cases) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val list = json.decodeFromJsonElement(evs, o["list"]!!)
            val events = json.decodeFromJsonElement(evs, o["events"]!!)
            val removed = o["removed"]!!.jsonArray.map { it.jsonPrimitive.content }
            val start = o["start"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.doubleOrNull
            val got = ChatDelta.apply(list, events, removed, start)
            val want = o["want"]?.takeIf { it !is JsonNull }?.jsonArray?.map { it.jsonPrimitive.content }
            assertEquals(name, want, got?.map { "${it.id}/${it.text ?: ""}" })
        }
    }

    @Test
    fun pathSendsTheVersionWithThePageQuery() {
        // The page's query goes along, so an older server that does not know `since` answers the page as before.
        assertEquals("/api/tasks/t1/events?folded=1&limit=300&item=2&since=ab.12", ChatPage.path("t1", true, 300, since = "ab.12"))
        assertEquals("/api/tasks/t1/events?folded=1&limit=300&item=2", ChatPage.path("t1", true, 300))
    }

    @Test
    fun decodesADeltaAResetAndAPage() {
        val delta = ChatPage.decodePoll("""{"events":[{"id":"a","at":1,"kind":"assistant","text":"hi"}],"removed":["b"],"version":"x.2"}""") as ChatPage.Poll.Delta
        assertEquals(listOf("a"), delta.events.map { it.id })
        assertEquals(listOf("b"), delta.removed)
        assertEquals("x.2", delta.version)
        assertTrue(ChatPage.decodePoll("""{"reset":true,"version":"y.1"}""") is ChatPage.Poll.Reset)
        // A server that ignores `since` answers the page: start again from it.
        val page = (ChatPage.decodePoll("""{"events":[{"id":"a","at":1,"kind":"assistant","text":"hi"}],"older":4,"from":"a","version":"x.3"}""") as ChatPage.Poll.Page).page
        assertEquals(listOf("a"), page.events.map { it.id })
        assertEquals(4, page.older)
        assertEquals("a", page.from)
        assertEquals("x.3", page.version)
        // A server from before pages: the plain list, no version (the poll never sends `since` then).
        val whole = (ChatPage.decodePoll("""[{"id":"a","at":1,"kind":"assistant","text":"hi"}]""") as ChatPage.Poll.Page).page
        assertEquals(listOf("a"), whole.events.map { it.id })
        assertNull(whole.version)
    }

    @Test
    fun aFoldRowKeepsItsTimes() {
        val fold = json.decodeFromString(ChatEvent.serializer(), """{"id":"fold-f","at":3,"kind":"fold","from":"f","start":3,"end":6}""")
        assertEquals(3.0, fold.start)
        assertEquals(6.0, fold.end)
    }
}
