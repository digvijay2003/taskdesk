package dev.taskdesk.mobile

import dev.taskdesk.mobile.Previews.Kind
import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.api.json
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PreviewsTest {
    @Test
    fun kindsAndAddresses() {
        assertEquals(Kind.TASK_FILE, Previews.kindOf("/preview/abc123/report/index.html"))
        assertEquals("/preview/abc123/report/index.html", Previews.resolve("/preview/abc123/report/index.html"))
        assertEquals(Kind.WEB, Previews.kindOf("https://box.example.com:8443/versions.html"))
        assertEquals(Kind.WEB, Previews.kindOf("https://claude.ai/public/artifacts/1234"))
        assertEquals(Kind.WEB, Previews.kindOf("https://abc.claude.site/artifacts/x"))
        assertEquals("https://claude.ai/public/artifacts/1234", Previews.resolve("https://claude.ai/public/artifacts/1234"))
        for (u in listOf("http://localhost:5173/", "http://127.0.0.1:8080/x", "https://localhost", "http://LOCALHOST:3000?x=1", "http://[::1]:4000/")) {
            assertEquals(u, Kind.ON_COMPUTER, Previews.kindOf(u))
            assertNull(Previews.resolve(u))
        }
        // A host that only starts with "localhost" is a web page.
        assertEquals(Kind.WEB, Previews.kindOf("https://localhost.example.com/"))
        assertEquals(Kind.NONE, Previews.kindOf("file:///tmp/a.html"))
        assertNull(Previews.resolve("file:///tmp/a.html"))
    }

    @Test
    fun resolveGivesTheAppsOwnForm() {
        assertEquals("/preview/abc123/report/index.html", Previews.resolve("/preview/abc123/report/index.html"))
        assertEquals("taskdesk://netshare/0123456789abcdef/app?x=1", Previews.resolve("taskdesk://netshare/0123456789abcdef/app?x=1"))
        assertEquals("taskdesk://netshare/0123456789abcdef", Previews.resolve("/s/0123456789abcdef/"))
    }

    @Test
    fun loopbackAddressesMapBothWays() {
        val id = "0123456789abcdef"
        assertEquals("http://127.0.0.1:40123/preview/abc/docs/My%20Plan.md?raw=1", PreviewAddress.fileUrl(40123, "/preview/abc/docs/My%20Plan.md?raw=1"))
        assertEquals("http://127.0.0.1:41000/__td/open/tok?to=%2Fapp%2Fa%20b%3Fx%3D1%26y%3D2", PreviewAddress.openUrl(41000, "tok", "/app/a b?x=1&y=2"))
        assertEquals("http://127.0.0.1:41000/__td/open/tok?to=%2F", PreviewAddress.openUrl(41000, "tok", "/"))
        val shares = mapOf(41000 to id)
        // Files: back to the server path; the share's open address: back to the page it leads to; its pages: share links.
        assertEquals("/preview/abc/docs/My%20Plan.md?raw=1#top", PreviewAddress.toApp("http://127.0.0.1:40123/preview/abc/docs/My%20Plan.md?raw=1#top", 40123, shares))
        assertEquals("taskdesk://netshare/$id/app/a%20b?x=1&y=2", PreviewAddress.toApp(PreviewAddress.openUrl(41000, "tok", "/app/a%20b?x=1&y=2"), 40123, shares))
        assertEquals("taskdesk://netshare/$id", PreviewAddress.toApp(PreviewAddress.openUrl(41000, "tok", "/"), 40123, shares))
        assertEquals("taskdesk://netshare/$id/login", PreviewAddress.toApp("http://127.0.0.1:41000/login", 40123, shares))
        // An open address that leads off the share goes to its root; web pages and foreign ports stay as they are.
        assertEquals("taskdesk://netshare/$id", PreviewAddress.toApp("http://127.0.0.1:41000/__td/open/tok?to=//evil.example/", 40123, shares))
        assertEquals("https://claude.ai/a", PreviewAddress.toApp("https://claude.ai/a", 40123, shares))
        assertEquals("http://127.0.0.1:9999/x", PreviewAddress.toApp("http://127.0.0.1:9999/x", 40123, shares))
        assertEquals("http://127.0.0.1:40123/x", PreviewAddress.toApp("http://127.0.0.1:40123/x", null, emptyMap()))
    }

    @Test
    fun loopbackNames() {
        assertEquals(40123, PreviewAddress.loopbackPort("http://127.0.0.1:40123/x"))
        for (u in listOf("https://127.0.0.1:40123/", "http://127.0.0.1/", "http://localhost:40123/", "http://127.0.0.2:5/", "nonsense", "http://127.0.0.1.evil.example:5/"))
            assertNull(u, PreviewAddress.loopbackPort(u))
        for (u in listOf("http://localhost:1/", "https://LOCALHOST/", "http://127.0.0.1:5/", "http://[::1]:5/", "http://0.0.0.0:5/", "http://a.localhost:5/"))
            assertTrue(u, PreviewAddress.isLoopback(u))
        for (u in listOf("https://claude.ai/", "https://localhost.example.com/", "http://127.0.0.1.evil.example/")) assertFalse(u, PreviewAddress.isLoopback(u))
    }

    @Test
    fun namesWhereAndAgo() {
        assertEquals("index.html", Previews.whereOf("/preview/abc123/report/index.html?x=1"))
        assertEquals("page.html", Previews.whereOf("/preview/abc123/sub/page.html"))
        assertEquals("Shared page", Previews.whereOf("taskdesk://netshare/0123456789abcdef"))
        assertEquals("/app", Previews.whereOf("taskdesk://netshare/0123456789abcdef/app"))
        assertEquals("box.example.com:8443", Previews.whereOf("https://box.example.com:8443/versions.html"))
        assertEquals("claude.ai", Previews.whereOf("https://claude.ai/public/artifacts/1"))
        assertEquals("Checkout", Previews.nameOf("https://x.example/a", "  Checkout "))
        assertEquals("box:8443/versions.html", Previews.nameOf("https://box.example.com:8443/versions.html", ""))
        assertEquals("report.pdf", Previews.nameOf("/preview/t/report.pdf", ""))
        val now = 1_800_000_000_000.0
        assertEquals("now", Previews.ago(now - 10_000, now))
        assertEquals("5 min", Previews.ago(now - 5 * 60_000, now))
        assertEquals("2 h", Previews.ago(now - 2 * 3_600_000, now))
        assertEquals("3 d", Previews.ago(now - 3 * 86_400_000.0, now))
        assertFalse(Previews.away(null, "http://h/a"))
        assertFalse(Previews.away("http://h/a/#top", "http://h/a"))
        assertTrue(Previews.away("http://h/b", "http://h/a"))
    }

    @Test
    fun taskReadsPreviews() {
        val t = json.decodeFromString(TaskItem.serializer(), """{"id":"t1","previews":[{"url":"/preview/a/x.html","label":"X","at":5}],"other":1}""")
        assertEquals(listOf(TaskItem.PreviewRef("/preview/a/x.html", "X", 5.0)), t.previews)
        assertNull(json.decodeFromString(TaskItem.serializer(), """{"id":"t2"}""").previews)
        val f = json.decodeFromString(TaskItem.serializer(), """{"id":"t3","previews":[{"url":"/preview/a/index.html","label":"index.html","at":7,"path":"/srv/work/site/index.html"}]}""")
        assertEquals("/srv/work/site/index.html", f.previews!![0].path)
    }

    /** A server before `localBrowserPages` sends only `previews`: they are the task's local browser pages. */
    @Test
    fun olderServersPreviewsAreTheLocalBrowserPages() {
        val old = json.decodeFromString(TaskItem.serializer(), """{"id":"t1","previews":[{"url":"/preview/a/x.html","label":"X","at":5}]}""")
        assertNull(old.localBrowserPages)
        assertEquals(listOf(TaskItem.PreviewRef("/preview/a/x.html", "X", 5.0)), old.effectiveLocalBrowserPages)
        val both = json.decodeFromString(TaskItem.serializer(), """{"id":"t2","localBrowserPages":[{"url":"/local-browser/a/y.html","label":"Y","at":6}],"previews":[{"url":"/preview/a/x.html","label":"X","at":5}]}""")
        assertEquals(listOf("/local-browser/a/y.html"), both.effectiveLocalBrowserPages.map { it.url })
        assertTrue(json.decodeFromString(TaskItem.serializer(), """{"id":"t3"}""").effectiveLocalBrowserPages.isEmpty())
    }

    // #1413: the agent's newest page waits until it is opened on this phone; pages from before the app tracked it do not.
    @Test
    fun unseenIsTheNewestPageUntilOpened() {
        val a = TaskItem.PreviewRef("/preview/t/a.html", "A", 200.0)
        val b = TaskItem.PreviewRef("https://box.example.com/", "B", 100.0)
        assertEquals(a, PreviewSeen.unseen(listOf(a, b), seen = null, since = 50.0))
        assertEquals(a, PreviewSeen.unseen(listOf(a, b), seen = 100.0, since = 50.0))
        assertNull(PreviewSeen.unseen(listOf(a, b), seen = 200.0, since = 50.0))
        assertNull(PreviewSeen.unseen(listOf(a, b), seen = null, since = 300.0))
        assertNull(PreviewSeen.unseen(emptyList(), seen = null, since = 0.0))
    }

    @Test
    fun aPreviewOpenedBetweenAppStartAndFirstChatIsUnseen() {
        val beforeStartup = TaskItem.PreviewRef("/preview/t/old.html", "Old", 90.0)
        val afterStartup = TaskItem.PreviewRef("/preview/t/new.html", "New", 110.0)
        val appStartedAt = 100.0
        assertEquals(afterStartup, PreviewSeen.unseen(listOf(afterStartup, beforeStartup), seen = null, since = appStartedAt))
        assertNull(PreviewSeen.unseen(listOf(beforeStartup), seen = null, since = appStartedAt))
    }

    // #1413: a tapped server path opens the task's preview of it, else a note; other links go the usual way.
    @Test
    fun aTappedServerPath() {
        val site = TaskItem.PreviewRef("/preview/tok1/index.html", "Pricing", 300.0, "/home/td-alice/work/site/index.html")
        val folder = TaskItem.PreviewRef("/preview/tok2/", "docs", 200.0, "/home/td-alice/work/docs")
        val old = TaskItem.PreviewRef("/preview/tok3/My%20Plan.md", "My Plan.md", 100.0)
        val web = TaskItem.PreviewRef("https://box.example.com:8443/", "App", 50.0)
        val all = listOf(site, folder, old, web)
        assertEquals(PreviewTap.Result.Open(site), PreviewTap.of("/home/td-alice/work/site/index.html", all))
        assertEquals(PreviewTap.Result.Open(site), PreviewTap.of("file:///home/td-alice/work/site/index.html", all))
        assertEquals(PreviewTap.Result.Open(site), PreviewTap.of("~/work/site/index.html", all))
        assertEquals(PreviewTap.Result.Open(folder), PreviewTap.of("/home/td-alice/work/docs/", all))
        assertEquals(PreviewTap.Result.Open(folder), PreviewTap.of("/home/td-alice/work/docs/index.html", all))
        // An older server sent no path: the same file name.
        assertEquals(PreviewTap.Result.Open(old), PreviewTap.of("/tmp/out/My%20Plan.md", all))
        assertEquals(PreviewTap.Result.Open(site), PreviewTap.of("/preview/tok1/index.html", all))
        assertEquals(PreviewTap.Result.ServerFile, PreviewTap.of("/home/td-alice/work/notes.txt", all))
        assertEquals(PreviewTap.Result.ServerFile, PreviewTap.of("file:///etc/hosts", emptyList()))
        for (u in listOf("https://example.com/a.html", "mailto:a@example.com", "//cdn.example.com/x", "relative/a.html", "/", "/preview/other/x.html")) {
            assertEquals(u, PreviewTap.Result.Other, PreviewTap.of(u, all))
        }
        assertEquals("/tmp/a b.html", PreviewTap.serverPath("file://localhost/tmp/a%20b.html"))
        assertEquals("This file is on the server; ask the agent to open it in the local browser.", PreviewTap.NOTE)
    }
}

/** Every case of web/picker.cases.json (made from web/picker.ts; web/picker.test.ts and the iPhone run them too). */
class PicksTest {
    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("picker.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 3)
        for (c in cases) {
            val o = c.jsonObject
            val (body, picks) = Picks.split(o["text"]!!.jsonPrimitive.content)
            assertEquals(o["body"]!!.jsonPrimitive.content, body)
            val want = o["picks"]!!.jsonArray.map { p ->
                val q = p.jsonObject
                fun s(k: String) = q[k]!!.jsonPrimitive.content
                Picks.Shown(q["n"]!!.jsonPrimitive.int, s("what"), s("source"), s("selector"), s("url"))
            }
            assertEquals(want, picks)
        }
    }

    /** The block's lines for a pick (web/picker.ts pickLines): the `lines` cases, from a pick of the preview's script or a server browser one. */
    @Test
    fun everyLinesCase() {
        val text = javaClass.classLoader!!.getResource("picker.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["lines"]!!.jsonArray
        assertTrue(cases.size >= 4)
        for (c in cases) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val pick = o["pick"]?.let { BrowserTools.json.decodeFromJsonElement(BrowserPick.serializer(), it) }
                ?: BrowserPick.fromServer(BrowserTools.json.decodeFromJsonElement(ServerPick.serializer(), o["info"]!!))
            assertEquals(name, o["lines"]!!.jsonArray.map { it.jsonPrimitive.content }, Picks.lines(pick, o["n"]!!.jsonPrimitive.int))
        }
    }

    @Test
    fun theBlockOnlyCountsOnItsOwnLine() {
        val t = "I mean ${Picks.HEAD} here"
        assertEquals(t to emptyList<Picks.Shown>(), Picks.split(t))
    }
}
