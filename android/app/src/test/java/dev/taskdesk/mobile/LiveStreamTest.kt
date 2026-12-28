package dev.taskdesk.mobile

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ServerSocket
import java.util.Collections
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** The push stream's client (LiveStream.kt), the same rules as the iPhone's LiveStreamTests: the parser, the events,
 *  the backoff and pauses, the relaxed polls, and one stream against a small local server. */
class LiveStreamTest {
    private fun events(vararg lines: String): List<SSEParser.Event> {
        val p = SSEParser()
        return lines.mapNotNull { p.line(it) }
    }

    @Test
    fun parsesEventsAndSkipsCommentsAndOtherFields() {
        val got = events("event: hello", "data: {\"hb\":20000}", "", ": hb", "retry: 2000", "", "event: task", "data: {\"id\":\"t1\"}\r", "\r")
        assertEquals(listOf(SSEParser.Event("hello", "{\"hb\":20000}"), SSEParser.Event("task", "{\"id\":\"t1\"}")), got)
        assertEquals(listOf(SSEParser.Event("message", "a\nb")), events("data: a", "data:b", ""))
    }

    @Test
    fun readsTheEventsItKnows() {
        assertEquals(StreamEvent.Hello(15_000), StreamEvent.parse(SSEParser.Event("hello", "{\"hb\":15000}")))
        assertEquals(StreamEvent.Hello(null), StreamEvent.parse(SSEParser.Event("hello", "{}")))
        assertEquals(StreamEvent.Tasks(null), StreamEvent.parse(SSEParser.Event("tasks", "{}")))
        assertEquals(StreamEvent.Task("t1"), StreamEvent.parse(SSEParser.Event("task", "{\"id\":\"t1\"}")))
        assertNull(StreamEvent.parse(SSEParser.Event("task", "{}")))
        assertEquals(StreamEvent.Replaced, StreamEvent.parse(SSEParser.Event("replaced", "{}")))
        assertEquals(StreamEvent.Restart(true), StreamEvent.parse(SSEParser.Event("restart", "{\"update\":true}")))
        assertEquals(StreamEvent.Restart(false), StreamEvent.parse(SSEParser.Event("restart", "{\"update\":false}")))
        // The open chat's agent text (`?task=`); newer kinds are for a newer app.
        assertEquals(StreamEvent.Delta("t1", 0, "x"), StreamEvent.parse(SSEParser.Event("delta", "{\"id\":\"t1\",\"at\":0,\"text\":\"x\"}")))
        assertEquals(StreamEvent.DeltaEnd("t1"), StreamEvent.parse(SSEParser.Event("delta-end", "{\"id\":\"t1\"}")))
        assertNull(StreamEvent.parse(SSEParser.Event("delta-end", "{}")))
        assertNull(StreamEvent.parse(SSEParser.Event("something-new", "{}")))
    }

    @Test
    fun anInlineListChange() {
        val ev = StreamEvent.parse(SSEParser.Event("tasks", "{\"etag\":\"W/\\\"b\\\"\",\"from\":\"W/\\\"a\\\"\",\"changed\":[{\"id\":\"t1\",\"title\":\"One\",\"updatedAt\":5}],\"gone\":[\"t2\"]}"))
        val c = (ev as StreamEvent.Tasks).change!!
        assertEquals("W/\"b\"", c.etag)
        assertEquals("W/\"a\"", c.from)
        assertEquals(listOf("t1"), c.changed.map { it.id })
        assertEquals(listOf("t2"), c.gone)
        assertNull(ListChange.parse("{\"etag\":"))
        assertTrue(ListChange.same("W/\"a\"", "\"a\""))
        assertFalse(ListChange.same("W/\"a\"", "W/\"b\""))
        // Only onto exactly the list it starts from, and not while a list load is on its way.
        assertTrue(LiveStream.takesChange(c, "\"a\"", loading = false))
        assertFalse(LiveStream.takesChange(c, "\"a\"", loading = true))
        assertFalse(LiveStream.takesChange(c, "W/\"x\"", loading = false))
        assertFalse(LiveStream.takesChange(c, null, loading = false))
    }

    @Test
    fun backoffAndPauses() {
        assertEquals(LiveStream.Next(null, 1_000, 1), LiveStream.after(LiveStream.End.FAILED, 0, 0))
        assertEquals(LiveStream.Next(null, 2_000, 2), LiveStream.after(LiveStream.End.FAILED, 1, 0))
        assertEquals(LiveStream.Next(null, 5_000, 3), LiveStream.after(LiveStream.End.FAILED, 2, 0))
        assertEquals(LiveStream.Next(null, 10_000, 9), LiveStream.after(LiveStream.End.FAILED, 8, 0))
        // A stream that lived 30 s starts its waits from 1 s again; a shorter one keeps backing off.
        assertEquals(LiveStream.Next(null, 1_000, 1), LiveStream.after(LiveStream.End.SAID, 5, 30_000))
        assertEquals(LiveStream.Next(null, 10_000, 6), LiveStream.after(LiveStream.End.SAID, 5, 29_000))
        assertEquals(3_600_000L, LiveStream.after(LiveStream.End.UNSUPPORTED, 0, 0).pauseMs)
        assertEquals(3_600_000L, LiveStream.after(LiveStream.End.REFUSED, 0, 0).pauseMs)
        assertEquals(300_000L, LiveStream.after(LiveStream.End.REPLACED, 0, 0).pauseMs)
        assertEquals(50_000L, LiveStream.idleWait(20_000))
        assertEquals(45_000L, LiveStream.idleWait(10_000))
        assertEquals(75_000L, LiveStream.idleWait(30_000))
        assertEquals("/api/stream", LiveStream.path(null, null))
        assertEquals("/api/stream?list=W%2F%22a%22", LiveStream.path(null, "W/\"a\""))
        // The open chat goes along as `?task=`, encoded as on the iPhone (everything but letters and digits).
        assertEquals("/api/stream?task=t%2D1&list=W%2F%22a%22", LiveStream.path("t-1", "W/\"a\""))
        assertEquals("/api/stream?task=t1", LiveStream.path("t1", ""))
    }

    @Test
    fun theEventsInOrder() {
        val got = events(*"event: hello\ndata: {\"hb\":20000}\n\nevent: task\ndata: {\"id\":\"t1\"}\n\nevent: delta\ndata: {\"id\":\"t1\",\"at\":0,\"text\":\"Hi\"}\n\nevent: delta-end\ndata: {\"id\":\"t1\"}\n\nevent: replaced\ndata: {}\n\nevent: tasks\ndata: {}\n\nevent: future\ndata: {}\n\n".split("\n").toTypedArray())
            .mapNotNull { StreamEvent.parse(it) }
        assertEquals(listOf(StreamEvent.Hello(20_000), StreamEvent.Task("t1"), StreamEvent.Delta("t1", 0, "Hi"), StreamEvent.DeltaEnd("t1"), StreamEvent.Replaced, StreamEvent.Tasks(null)), got)
    }

    /** Applying what the queue lets out, in order, gives the same text as applying every piece. */
    private fun merged(pieces: List<Triple<String, Int, String>>, queued: Boolean): Map<String, String> {
        val texts = HashMap<String, DeltaMerge>()
        fun apply(id: String, at: Int, text: String) { texts.getOrPut(id) { DeltaMerge() }.apply(at, text) }
        if (queued) {
            val q = DeltaQueue()
            for ((id, at, text) in pieces) for (p in q.add(id, at, text)) apply(p.id, p.at, p.text)
            for (p in q.take()) apply(p.id, p.at, p.text)
            assertEquals(emptyList<DeltaQueue.Piece>(), q.waiting)
        } else {
            for ((id, at, text) in pieces) apply(id, at, text)
        }
        return texts.mapValues { it.value.text }
    }

    @Test
    fun queuedPiecesJoinAndGiveTheSameText() {
        val q = DeltaQueue()
        assertEquals(emptyList<DeltaQueue.Piece>(), q.add("t", 0, "Hel"))
        assertEquals(emptyList<DeltaQueue.Piece>(), q.add("t", 3, "lo \uD83D\uDE00"))
        assertEquals("UTF-16 offsets: the emoji is two units", emptyList<DeltaQueue.Piece>(), q.add("t", 8, "!"))
        assertEquals(listOf(DeltaQueue.Piece("t", 0, "Hello \uD83D\uDE00!", 9)), q.take())

        val cases = listOf(
            listOf(Triple("t", 0, "a"), Triple("t", 1, "b"), Triple("t", 2, "c")),
            listOf(Triple("t", 0, "old"), Triple("t", 3, " text"), Triple("t", 0, "new"), Triple("t", 3, "er")),
            listOf(Triple("t", 0, "abc"), Triple("t", 9, "missed"), Triple("t", 3, "d")),
            listOf(Triple("a", 0, "one"), Triple("b", 0, "two"), Triple("a", 3, "!"), Triple("b", 3, "?")),
            listOf(Triple("t", 5, "late"), Triple("t", 0, "start")),
            // A surrogate pair split across two pieces still adds up (each half is one unit).
            listOf(Triple("t", 0, "x\uD83D"), Triple("t", 2, "\uDE00y"), Triple("t", 4, "z")),
        )
        for (c in cases) assertEquals("$c", merged(c, queued = false), merged(c, queued = true))
        assertEquals("x\uD83D\uDE00yz", merged(cases.last(), queued = true)["t"])
    }

    @Test
    fun aPieceThatCannotJoinSendsTheWaitingOneFirst() {
        val q = DeltaQueue()
        q.add("t", 0, "abc")
        assertEquals(listOf(DeltaQueue.Piece("t", 0, "abc", 3)), q.add("t", 9, "x"))
        assertEquals(listOf(DeltaQueue.Piece("t", 9, "x", 1)), q.take())
    }

    @Test
    fun thePollsRelaxWhileConnected() {
        // Without the stream: the list and the chat every 4 s, as before.
        assertEquals(true to true, LiveStream.pollPlan(false, 100_000, 99_000, 99_000))
        // Connected: the list (with the to-dos, issues and Bots) every 30 s, the open chat every 15 s.
        assertEquals(false to false, LiveStream.pollPlan(true, 100_000, 90_000, 90_000))
        assertEquals(false to true, LiveStream.pollPlan(true, 100_000, 80_000, 85_000))
        assertEquals(true to true, LiveStream.pollPlan(true, 100_000, 70_000, 85_000))
        assertEquals(true to false, LiveStream.pollPlan(true, 100_000, 70_000, 90_000))
        assertEquals(30_000L, LiveStream.LIST_FALLBACK_MS)
        assertEquals(15_000L, LiveStream.CHAT_FALLBACK_MS)
    }

    /** A small server that answers each connection with `body` (or `status`), and counts the requests. */
    private class Server(val status: Int = 200, val body: (Int) -> String) {
        val socket = ServerSocket(0)
        val paths: MutableList<String> = Collections.synchronizedList(mutableListOf())
        init {
            thread(isDaemon = true) {
                var n = 0
                while (!socket.isClosed) {
                    val c = runCatching { socket.accept() }.getOrNull() ?: break
                    val i = n++
                    thread(isDaemon = true) {
                        c.use {
                            val r = it.getInputStream().bufferedReader()
                            paths += r.readLine().split(' ')[1]
                            while (r.readLine()?.isNotEmpty() == true) {}
                            val out = it.getOutputStream()
                            out.write("HTTP/1.1 $status X\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n".toByteArray())
                            out.write(body(i).toByteArray())
                            out.flush()
                            Thread.sleep(300)
                        }
                    }
                }
            }
        }
        val port get() = socket.localPort
    }

    private val http = OkHttpClient.Builder().build()
    private fun opener(port: Int): suspend (Pairing, String, Long) -> okhttp3.Call = { _, path, idle ->
        http.newBuilder().readTimeout(idle, TimeUnit.MILLISECONDS).build().newCall(Request.Builder().url("http://127.0.0.1:$port$path").build())
    }
    private val pairing = Pairing("example.com", 5272, "t", MeshLink("https://mesh.example.com", "taskdesk:5272"))

    @Test
    fun aStreamConnectsAndBringsTheChanges() = runBlocking {
        val server = Server { i ->
            if (i > 0) "" else "event: hello\ndata: {\"hb\":20000}\n\n" +
                "event: tasks\ndata: {\"etag\":\"\\\"b\\\"\",\"from\":\"\\\"a\\\"\",\"changed\":[],\"gone\":[\"t2\"]}\n\n" +
                ": hb\n\nevent: task\ndata: {\"id\":\"t1\"}\n\nevent: tasks\ndata: {}\n\n"
        }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val lists = Collections.synchronizedList(mutableListOf<ListChange?>())
        val chats = Collections.synchronizedList(mutableListOf<String?>())
        val s = LiveStream(scope, opener(server.port))
        s.onList = { lists += it }
        s.onTask = { chats += it }
        s.listEtag = { "\"a\"" }
        s.start(pairing)
        withTimeout(5_000) { while (lists.size < 3) delay(10) }
        // hello: the list and every open chat load (a change may have been missed while it was down).
        assertNull(lists[0])
        assertEquals(listOf("t2"), lists[1]!!.gone)
        assertNull(lists[2])
        assertEquals(listOf(null, "t1"), chats.toList())
        assertEquals("/api/stream?list=%22a%22", server.paths[0])
        // The connection ended: no longer connected, and it comes back by itself after the backoff.
        withTimeout(5_000) { while (server.paths.size < 2) delay(20) }
        assertFalse(s.connected)
        s.stop()
        scope.cancel()
        server.socket.close()
    }

    @Test
    fun theOpenChatsTextComesOnTheStream() = runBlocking {
        // Two pieces (the second joins the first in the queue) and the end; then, on the next connection, nothing.
        val server = Server { i ->
            if (i > 0) "event: hello\ndata: {}\n\n" else "event: hello\ndata: {}\n\n" +
                "event: delta\ndata: {\"id\":\"ls-t1\",\"at\":0,\"text\":\"Hel\"}\n\n" +
                "event: delta\ndata: {\"id\":\"ls-t1\",\"at\":3,\"text\":\"lo \\ud83d\\ude00\"}\n\n" +
                "event: delta-end\ndata: {\"id\":\"ls-t1\"}\n\n"
        }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val s = LiveStream(scope, opener(server.port))
        val box = AgentText.of("ls-t1")
        var ends = 0
        box.onEnd = { ends++ }
        s.watch("ls-t1", pairing)
        s.start(pairing)
        withTimeout(5_000) { while (box.shown.value != "Hello \uD83D\uDE00") delay(10) }
        assertEquals("/api/stream?task=ls%2Dt1", server.paths[0])
        // The end came after its last piece (it sent the waiting piece first).
        withTimeout(5_000) { while (ends < 1) delay(10) }
        assertTrue(box.active.value)
        // Another chat: a new connection for it at once (the same one again changes nothing).
        withTimeout(5_000) { while (server.paths.size < 2) delay(10) }
        val before = server.paths.size
        s.watch("ls-t2", pairing)
        withTimeout(5_000) { while (server.paths.none { it.startsWith("/api/stream?task=ls%2Dt2") }) delay(10) }
        assertEquals("ls-t2", s.watching)
        assertTrue(server.paths.size > before)
        s.stop()
        scope.cancel()
        server.socket.close()
        AgentText.resetAll()
    }

    @Test
    fun replacedPausesAndTheFrontEndsThePause() = runBlocking {
        val server = Server { "event: hello\ndata: {}\n\nevent: replaced\ndata: {}\n\n" }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val s = LiveStream(scope, opener(server.port))
        s.start(pairing)
        withTimeout(5_000) { while (server.paths.size < 1) delay(10) }
        delay(1_500)
        assertEquals("replaced: paused, no new try", 1, server.paths.size)
        s.start(pairing)
        delay(300)
        assertEquals("still paused", 1, server.paths.size)
        s.start(pairing, front = true)
        withTimeout(5_000) { while (server.paths.size < 2) delay(10) }
        s.stop()
        scope.cancel()
        server.socket.close()
    }

    @Test
    fun anOlderServerWithoutTheRoutePauses() = runBlocking {
        val server = Server(status = 404) { "" }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val s = LiveStream(scope, opener(server.port))
        var listed = 0
        s.onList = { listed++ }
        s.start(pairing)
        withTimeout(5_000) { while (server.paths.size < 1) delay(10) }
        delay(1_500)
        assertEquals(1, server.paths.size)
        assertEquals(0, listed)
        assertFalse(s.connected)
        s.stop()
        scope.cancel()
        server.socket.close()
    }

    @Test
    fun theDemoHasNoStream() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        var opened = false
        val s = LiveStream(scope) { _, _, _ -> opened = true; error("never") }
        s.start(Pairing.demo)
        s.start(null)
        Thread.sleep(200)
        assertFalse(opened)
        assertNotNull(s)
        scope.cancel()
    }
}
