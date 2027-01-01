package dev.taskdesk.mobile

import android.os.Looper
import dev.taskdesk.mobile.api.ChatEvent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.Collections

/** Undo of a chat just made: every case of web/undo.cases.json (the web's chatWentOn and the iPhone's NewChatUndoTests
 *  run the same), and the toast's Undo of a to-do handed to an agent, which had none. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NewChatUndoTest {
    @Test fun cases() {
        val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("undo.cases.json")!!.readText()).jsonObject
        assertEquals(NewChatUndo.FORKED_FROM, file["forkedFrom"]!!.jsonPrimitive.content)
        val cases = file["cases"]!!.jsonArray.map { it.jsonObject }
        assertTrue(cases.size > 5)
        for (c in cases) {
            val chat = c["chat"]!!.jsonArray.mapIndexed { i, e ->
                val o = e.jsonObject
                ChatEvent(id = "e$i", kind = o["kind"]!!.jsonPrimitive.content, hidden = o["hidden"]?.jsonPrimitive?.contentOrNull, labelKey = o["labelKey"]?.jsonPrimitive?.contentOrNull)
            }
            assertEquals(c["name"]!!.jsonPrimitive.content, c["wentOn"]!!.jsonPrimitive.boolean, NewChatUndo.wentOn(chat))
        }
        for (c in file["clip"]!!.jsonArray.map { it.jsonObject }) {
            val max = c["max"]!!.jsonPrimitive.content.toInt()
            assertEquals(c["name"]!!.jsonPrimitive.content, c["out"]!!.jsonPrimitive.content, UndoText.clip(c["text"]!!.jsonPrimitive.content, max))
        }
    }

    private var server: LocalHttpStub? = null
    @After fun tearDown() { server?.stop(); server = null }

    private fun waitFor(what: String, done: () -> Boolean) {
        repeat(400) {
            shadowOf(Looper.getMainLooper()).idle()
            if (done()) return
            Thread.sleep(10)
        }
        throw AssertionError("timed out: $what")
    }

    private fun handOver(events: String, workArrived: Boolean = false): Pair<Store, List<String>> {
        val asked = Collections.synchronizedList(mutableListOf<String>())
        val json = mapOf("Content-Type" to "application/json")
        val s = LocalHttpStub { req ->
            if (req.method == "POST") asked.add(req.path)
            when {
                req.method == "POST" && req.path == "/api/tasks" -> LocalHttpStub.Action.Reply(200, json, """{"id":"t1","title":"Water the plants","status":"working"}""")
                req.path.startsWith("/api/tasks/t1/events") -> LocalHttpStub.Action.Reply(200, json, """{"events":$events}""")
                workArrived && req.path == "/api/tasks/t1/undo-create" -> LocalHttpStub.Action.Reply(409, json, """{"error":"The chat has work in it now. Delete it from its menu."}""")
                req.path.startsWith("/api/tasks/t1/") -> LocalHttpStub.Action.Reply(200, json, "{}")
                req.path.startsWith("/api/tasks") -> LocalHttpStub.Action.Reply(200, json, "[]")
                else -> LocalHttpStub.Action.Reply(404, json, "{}")
            }
        }
        server = s
        val store = Store(RuntimeEnvironment.getApplication())
        store.pairing.value = Pairing("127.0.0.1", s.port, "b".repeat(32))
        store.todoToAgent(TodoRules.Entry("own-1", "Water the plants", null, null, null, 0.0, "own-1", null, null, null))
        waitFor("the toast") { store.toast.value?.undo != null }
        assertEquals("Handed “Water the plants” to an agent", store.toast.value!!.text)
        return store to asked
    }

    @Test fun undoOfAHandedOverToDoDeletesItsNewChat() {
        val (store, asked) = handOver("""[{"id":"u1","kind":"user","text":"Water the plants"}]""")
        store.toast.value!!.undo!!()
        waitFor("the chat is deleted") { "/api/tasks/t1/undo-create" in asked }
        assertEquals(listOf("/api/tasks", "/api/tasks/t1/undo-create"), asked)
    }

    @Test fun undoKeepsWorkThatArrivedAfterTheRead() {
        val (store, asked) = handOver("[]", workArrived = true)
        store.toast.value!!.undo!!()
        waitFor("the refusal") { store.toast.value?.text?.contains("has work in it now") == true }
        assertEquals(listOf("/api/tasks", "/api/tasks/t1/undo-create"), asked)
    }

    @Test fun undoKeepsAChatThatAlreadyHasWork() {
        val (store, asked) = handOver("""[{"id":"u1","kind":"user","text":"Water the plants"},{"id":"a1","kind":"assistant","text":"Done"}]""")
        store.toast.value!!.undo!!()
        waitFor("the toast says why") { store.toast.value?.text?.startsWith("Can't undo") == true }
        assertEquals("Can't undo: Handed “Water the plants” to an agent. The chat has work in it now. Delete it from its menu.", store.toast.value!!.text)
        assertEquals(listOf("/api/tasks"), asked)
    }

    private fun stub(asked: MutableList<String>, events: String) = LocalHttpStub { req ->
        val json = mapOf("Content-Type" to "application/json")
        if (req.method == "POST") asked.add(req.path)
        when {
            req.method == "POST" && req.path == "/api/tasks" -> LocalHttpStub.Action.Reply(200, json, """{"id":"n1","title":"Plan the trip","status":"working"}""")
            req.path == "/api/tasks/a/side" -> LocalHttpStub.Action.Reply(200, json, """{"newTaskId":"s1"}""")
            Regex("/api/tasks/[^/]+/events.*").matches(req.path) -> LocalHttpStub.Action.Reply(200, json, """{"events":$events}""")
            Regex("/api/tasks/[^/?]+(/.*)?").matches(req.path) && req.method == "POST" -> LocalHttpStub.Action.Reply(200, json, "{}")
            req.path.startsWith("/api/tasks/s1") -> LocalHttpStub.Action.Reply(200, json, """{"id":"s1","title":"Side","status":"input","sideOf":"a"}""")
            req.path.startsWith("/api/tasks") -> LocalHttpStub.Action.Reply(200, json, "[]")
            else -> LocalHttpStub.Action.Reply(404, json, "{}")
        }
    }

    @Test fun undoOfANewChatGivesItsTextBackAndOpensNewChatOnce() {
        val asked = Collections.synchronizedList(mutableListOf<String>())
        val s = stub(asked, """[{"id":"u1","kind":"user","text":"Plan the trip"}]""").also { server = it }
        val store = Store(RuntimeEnvironment.getApplication())
        store.pairing.value = Pairing("127.0.0.1", s.port, "b".repeat(32))
        store.newTask("Plan the trip", "~", null) {}
        waitFor("the toast") { store.toast.value?.undo != null && store.toast.value!!.text.startsWith("Started the new chat") }
        store.toast.value!!.undo!!()
        waitFor("the chat is deleted") { asked.any { it.endsWith("/undo-create") } }
        waitFor("the text is back") { store.waitingDrafts.value.any { it.text == "Plan the trip" } }
        // One event, taken once: an activity made again (dark mode) does not open New chat a second time.
        assertTrue(store.newChatAgain.tryReceive().isSuccess)
        assertTrue(store.newChatAgain.tryReceive().isFailure)
    }

    @Test fun undoOfASideChatArchivesIt() {
        val asked = Collections.synchronizedList(mutableListOf<String>())
        val s = stub(asked, "[]").also { server = it }
        val store = Store(RuntimeEnvironment.getApplication())
        store.pairing.value = Pairing("127.0.0.1", s.port, "b".repeat(32))
        store.branch("a", null)
        waitFor("the toast") { store.toast.value?.undo != null }
        assertEquals("Opened a side chat", store.toast.value!!.text)
        store.toast.value!!.undo!!()
        waitFor("the side chat is archived") { "/api/tasks/s1/archive" in asked }
    }
}
