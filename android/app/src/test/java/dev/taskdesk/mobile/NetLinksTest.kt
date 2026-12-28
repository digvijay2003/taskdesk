package dev.taskdesk.mobile

import dev.taskdesk.mobile.NetLinks.Link
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/netlinks.cases.json (the iPhone's NetLinksTests and web/netlinks.test.ts run them too), and the share loader's paths. */
class NetLinksTest {
    @Test
    fun cases() {
        val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("netlinks.cases.json")!!.readText()).jsonObject
        val cases = file["cases"]!!.jsonArray
        assertTrue(cases.size > 10)
        for (c in cases.map { it.jsonObject }) {
            val name = c["name"]!!.jsonPrimitive.content
            val ctx = c["ctx"]!!.jsonObject
            val got = NetLinks.routeLink(
                c["url"]!!.jsonPrimitive.content,
                NetLinks.Ctx(ctx["mesh"]!!.jsonPrimitive.boolean, ctx["hosts"]!!.jsonArray.map { it.jsonPrimitive.content }),
            )
            val w = c["want"]!!.jsonObject
            val want: Link = when (val k = w["kind"]!!.jsonPrimitive.content) {
                "share" -> Link.Share(w["id"]!!.jsonPrimitive.content, w["path"]!!.jsonPrimitive.content)
                "local-browser", "preview" -> Link.LocalBrowser(w["path"]!!.jsonPrimitive.content)
                "port" -> Link.Port(w["port"]!!.jsonPrimitive.int, w["path"]!!.jsonPrimitive.content)
                "server" -> Link.Server(w["path"]!!.jsonPrimitive.content)
                "web" -> Link.Web
                else -> error("$name: unknown kind $k")
            }
            assertEquals(name, want, got)
        }
    }

    @Test
    fun shareLinks() {
        assertEquals("taskdesk://netshare/0123456789abcdef", NetLinks.shareLink("0123456789abcdef", "/"))
        assertEquals("taskdesk://netshare/0123456789abcdef/app?x=1", NetLinks.shareLink("0123456789abcdef", "/app?x=1"))
        // The link the app makes opens the same page again.
        assertEquals(Link.Share("0123456789abcdef", "/app?x=1"), NetLinks.routeLink("taskdesk://netshare/0123456789abcdef/app?x=1", NetLinks.NO_CTX))
    }

    /** A share link under the new name (DeepLink) opens like its `taskdesk://` form; `dreamshift://share?id=…` is none. */
    @Test
    fun newNameLinks() {
        assertEquals(Link.Share("0123456789abcdef", "/app?x=1"), NetLinks.routeLink("dreamshift://netshare/0123456789abcdef/app?x=1", NetLinks.NO_CTX))
        assertEquals(Link.Share("0123456789abcdef", "/"), NetLinks.routeLink("DreamShift://share/0123456789abcdef", NetLinks.NO_CTX))
        assertEquals(Link.Web, NetLinks.routeLink("dreamshift://share?id=7D9F3A2E-1C4B-4E8A-9F00-123456789ABC", NetLinks.NO_CTX))
        assertEquals(Previews.Kind.SHARE, Previews.kindOf("dreamshift://netshare/0123456789abcdef"))
    }

    @Test
    fun previewKinds() {
        val mesh = NetLinks.Ctx(true, listOf("taskdesk.mesh.internal"))
        assertEquals(Previews.Kind.SHARE, Previews.kindOf("taskdesk://netshare/0123456789abcdef"))
        assertEquals(Previews.Kind.SHARE, Previews.kindOf("/s/0123456789abcdef/"))
        assertEquals(Previews.Kind.SHARE, Previews.kindOf("http://0123456789abcdef.share.localhost:23456/"))
        assertEquals(Previews.Kind.PORT, Previews.kindOf("https://box.tailXXXX.ts.net:5173/", mesh))
        assertEquals(Previews.Kind.SERVER, Previews.kindOf("https://box.tailXXXX.ts.net/", mesh))
        assertEquals(Previews.Kind.TASK_FILE, Previews.kindOf("https://box.tailXXXX.ts.net/preview/abc/a.png", mesh))
        // An old chat link to a *.ts.net page without the Dreamshift network context loads as it is.
        assertEquals(Previews.Kind.WEB, Previews.kindOf("https://box.tailXXXX.ts.net:5173/"))
        assertEquals("taskdesk://netshare/0123456789abcdef/app?x=1", Previews.resolve("taskdesk://netshare/0123456789abcdef/app?x=1"))
        assertEquals("/preview/abc/a.png", Previews.resolve("https://box.tailXXXX.ts.net/preview/abc/a.png", mesh))
        assertNull(Previews.resolve("https://box.tailXXXX.ts.net:5173/", mesh))
    }

    @Test
    fun context() {
        assertEquals(NetLinks.NO_CTX, NetLinks.ctxOf(null))
        assertEquals(NetLinks.Ctx(false, listOf("box.example.com")), NetLinks.ctxOf(Pairing("box.example.com", 5272, "t")))
        val mesh = Pairing("taskdesk", 5272, "t", MeshLink("https://example.com", "taskdesk:5272"))
        assertEquals(NetLinks.Ctx(true, listOf("taskdesk")), NetLinks.ctxOf(mesh))
    }
}
