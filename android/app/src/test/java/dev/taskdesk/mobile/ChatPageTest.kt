package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatPage
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The open chat loads its end only (ChatPage, like the iPhone's ChatModel.page): a Bot's whole chat was 20 MB at
 *  every change (server/store.ts eventsPage brings the open cards and decision stacks along). Older pages come with
 *  `before`. */
class ChatPageTest {
    @Test fun pathAsksForAPageOfTheFoldedChat() {
        assertEquals("/api/tasks/t1/events?folded=1&limit=300&item=2", ChatPage.path("t1", true, ChatPage.SIZE))
        assertEquals("/api/tasks/t1/events?limit=60&item=2", ChatPage.path("t1", false, ChatPage.TAIL))
        assertEquals("/api/tasks/t1/events?folded=1&item=2", ChatPage.path("t1", true, null))
        assertEquals("/api/tasks/t1/events?item=2", ChatPage.path("t1", false, null))
    }

    @Test fun pathAsksForThePageBeforeAnEvent() {
        // An older page as the person scrolls up (ChatPaging, Store.loadEarlierChat): `before` comes after the limit.
        assertEquals("/api/tasks/t1/events?folded=1&limit=300&before=e42&item=2", ChatPage.path("t1", true, ChatPage.SIZE, before = "e42"))
        assertEquals("/api/tasks/t1/events?limit=300&before=a%2Fb+c%26d&item=2", ChatPage.path("t1", false, ChatPage.SIZE, before = "a/b c&d"))
    }

    /** Every request of web/chatwire.cases.json, the paths server/mobilewire.test.ts holds to their byte budgets (the
     *  iPhone's ChatPageTests builds them too): the open chat and a chat loaded ahead ask for a page of the app's size. */
    @Test fun buildsEveryRequestOfTheSharedCases() {
        val text = javaClass.classLoader!!.getResource("chatwire.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["requests"]!!.jsonArray.map { it.jsonObject }
        assertTrue(cases.size > 4)
        fun str(o: Map<String, kotlinx.serialization.json.JsonElement>, k: String) = o[k]?.jsonPrimitive?.contentOrNull
        for (c in cases) {
            val app = str(c, "app")
            if (app != null && app != "android") continue
            val path = str(c, "path")!!
            val got = when {
                path.startsWith("/api/tasks?") -> ChatPage.listPath(c["delta"]?.jsonPrimitive?.booleanOrNull ?: false)
                str(c, "fold") != null -> ChatPage.foldPath("t1", str(c, "fold")!!)
                else -> ChatPage.path("t1", c["folded"]?.jsonPrimitive?.booleanOrNull ?: false, c["limit"]?.jsonPrimitive?.intOrNull, str(c, "before"), str(c, "since"))
            }
            assertEquals(str(c, "name"), path, got)
        }
        assertEquals(ChatPage.SIZE, cases.first { str(it, "name") == "open chat" }["limit"]!!.jsonPrimitive.intOrNull)
        assertEquals(ChatPage.TAIL, cases.first { str(it, "name") == "chat loaded ahead" }["limit"]!!.jsonPrimitive.intOrNull)
        // The open chat's poll (Store.refresh, Api.chatPoll) sends the open chat's page query along with `since`.
        assertEquals(ChatPage.SIZE, cases.first { str(it, "name") == "poll since" }["limit"]!!.jsonPrimitive.intOrNull)
    }

    @Test fun decodesAPageAndAServerFromBeforePages() {
        val page = ChatPage.decode("""{"events":[{"id":"s","at":0,"kind":"stack"},{"id":"a","at":1,"kind":"assistant","text":"hi"}],"older":41,"version":"x.1","from":"a"}""")
        assertEquals(listOf("s", "a"), page.events.map { it.id })
        assertEquals(41, page.older)
        // Where the page's own run starts: the stack before it was carried along.
        assertEquals("a", page.from)
        // An older server answers the whole chat as a plain list: nothing is before it.
        val whole = ChatPage.decode("""[{"id":"a","at":1,"kind":"assistant","text":"hi"}]""")
        assertEquals(listOf("a"), whole.events.map { it.id })
        assertEquals(0, whole.older)
        assertEquals(null, whole.from)
    }
}
