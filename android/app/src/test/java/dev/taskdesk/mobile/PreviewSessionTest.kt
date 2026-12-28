package dev.taskdesk.mobile

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PreviewSessionTest {
    private val a = "0123456789abcdef"
    private val b = "fedcba9876543210"

    /** A node that keeps listener ports like the Go side (a share keeps its port while it is open). */
    private class FakeNode : PreviewNode {
        var files = 40000
        val shares = HashMap<String, PreviewNode.Share>()
        val released = ArrayList<String>()
        var fail: Exception? = null
        private var next = 41000
        override suspend fun files(): Int { fail?.let { throw it }; return files }
        override suspend fun share(id: String): PreviewNode.Share { fail?.let { throw it }; return shares.getOrPut(id) { PreviewNode.Share(next++, "tok$next") } }
        override fun release(id: String) { released += id }
    }

    @Test
    fun filesAndSharesLoadFromTheirListeners() = runBlocking {
        val n = FakeNode(); val s = PreviewSession(n)
        assertEquals("http://127.0.0.1:40000/preview/t/a.html?x=1", s.load("/preview/t/a.html?x=1"))
        val open = s.load("taskdesk://netshare/$a/app?x=1")!!
        assertTrue(open, open.startsWith("http://127.0.0.1:41000/__td/open/tok41001?to="))
        assertEquals("https://claude.ai/x", s.load("https://claude.ai/x"))
        assertNull(s.load("http://localhost:5173/"))
        assertNull(s.load("file:///tmp/a.html"))
        // Only its own listeners stay; the app's own form comes back.
        assertTrue(s.owns("http://127.0.0.1:40000/x")); assertTrue(s.owns("http://127.0.0.1:41000/x"))
        assertFalse(s.owns("http://127.0.0.1:9999/x")); assertFalse(s.owns("https://claude.ai/"))
        assertEquals("taskdesk://netshare/$a/app?x=1", s.toApp(open))
        assertEquals("/preview/t/a.html", s.toApp("http://127.0.0.1:40000/preview/t/a.html"))
        assertEquals(a, s.shareOf("http://127.0.0.1:41000/login")); assertNull(s.shareOf("http://127.0.0.1:40000/x"))
    }

    @Test
    fun theSameShareTwiceAndTwoSharesAreHeldOnceEach() = runBlocking {
        val n = FakeNode(); val s = PreviewSession(n)
        val one = s.load("taskdesk://netshare/$a/")!!
        val again = s.load("taskdesk://netshare/$a/other")!!
        assertEquals(one.substringBefore("?"), again.substringBefore("?"))
        val two = s.load("taskdesk://netshare/$b/")!!
        assertFalse(one.substringBefore("/__td") == two.substringBefore("/__td"))
        s.close()
        assertEquals(setOf(a, b), n.released.toSet()); assertEquals(2, n.released.size)
        // Closing twice gives nothing back twice.
        s.close(); assertEquals(2, n.released.size)
    }

    @Test
    fun aShareOpenedAfterTheCloseGoesBackAtOnce() = runBlocking {
        val n = FakeNode(); val s = PreviewSession(n)
        s.close()
        s.load("taskdesk://netshare/$a/")
        assertEquals(listOf(a), n.released)
        assertTrue(s.ports().isEmpty())
    }

    @Test
    fun navigatingInsideKeepsTheShare() = runBlocking {
        val n = FakeNode(); val s = PreviewSession(n)
        s.load("taskdesk://netshare/$a/")
        s.load("taskdesk://netshare/$a/page2")
        assertTrue(n.released.isEmpty())
        assertEquals(listOf(41000), s.ports())
    }

    @Test
    fun theFilesPortStaysAcrossANodeRestartAndFailuresSurface() = runBlocking {
        val n = FakeNode(); val s = PreviewSession(n)
        val first = s.load("/preview/t/a.html")
        n.fail = java.io.IOException("node starting")
        try { s.load("/preview/t/b.html"); org.junit.Assert.fail() } catch (e: java.io.IOException) { assertEquals("node starting", e.message) }
        n.fail = null
        assertEquals(first!!.substringBefore("/preview"), s.load("/preview/t/b.html")!!.substringBefore("/preview"))
        // A failed share start holds nothing.
        n.fail = java.io.IOException("x")
        try { s.load("taskdesk://netshare/$a/") } catch (_: java.io.IOException) {}
        s.close(); assertTrue(n.released.isEmpty())
    }

    @Test
    fun theLastPageOfAShareEndsItsListener() = runBlocking {
        val closed = ArrayList<String>()
        val backend = object : MeshPreviewNode.Backend {
            override fun files(bearer: String) = 40000
            override fun share(id: String, bearer: String) = """{"port":41000,"token":"t"}"""
            override fun closeShare(id: String) { closed += id }
        }
        val link = MeshLink("c", "t")
        val one = MeshPreviewNode(link, "bearer", backend) {}
        val two = MeshPreviewNode(link, "bearer", backend) {}
        assertEquals(PreviewNode.Share(41000, "t"), one.share(a)); two.share(a)
        one.release(a); assertTrue(closed.isEmpty())
        two.release(a); assertEquals(listOf(a), closed)
        two.release(a); assertEquals(listOf(a), closed)
    }
}
