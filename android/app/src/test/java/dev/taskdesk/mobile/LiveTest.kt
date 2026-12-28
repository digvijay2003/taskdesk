package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The live view's pure parts (Live.kt, DemoLive.kt): messages, where the picture sits, touches, the keyboard. */
class LiveTest {
    @Test fun parsesTheServersMessages() {
        val f = Live.parse("""{"t":"frame","data":"AAA=","w":412,"h":780}""") as LiveMsg.Frame
        assertEquals("AAA=", f.jpegBase64); assertEquals(412.0, f.w, 0.0); assertEquals(780.0, f.h, 0.0)

        val s = (Live.parse("""{"t":"state","running":true,"tabs":[{"id":"a","url":"https://x.example/","title":""}],"active":"a",
            "url":"https://x.example/","title":"X","agent":true,"paused":false,"manualPause":false,"fileChooser":{"multiple":true,"accept":"image/*"},"extra":1}""") as LiveMsg.State).state
        assertTrue(s.running); assertTrue(s.agent); assertEquals("a", s.active)
        assertEquals("https://x.example/", s.tabs.single().label)
        assertEquals(true, s.fileChooser?.multiple)
        assertNull(s.dialog)

        val d = (Live.parse("""{"t":"state","running":true,"tabs":[],"active":null,"url":"","title":"","agent":false,"paused":false,"manualPause":false,
            "dialog":{"id":"q1","type":"prompt","message":"Your name?","origin":"a.example","defaultPrompt":"Bob"}}""") as LiveMsg.State).state.dialog!!
        assertEquals("q1", d.id); assertEquals("prompt", d.type); assertEquals("Your name?", d.text); assertEquals("Bob", d.defaultPrompt)
        assertEquals(mapOf("t" to "dialog", "id" to "q1", "accept" to true, "text" to "Ada"), Live.dialogAnswer(d, true, "Ada"))
        assertEquals(mapOf("t" to "dialog", "id" to "q1", "accept" to false), Live.dialogAnswer(d, false, "Ada"))
        val leave = LivePageDialog(id = "q2", type = "beforeunload", message = "a page's own text")
        assertEquals(mapOf("t" to "dialog", "id" to "q2", "accept" to true), Live.dialogAnswer(leave, true, "x"))

        val focus = Live.parse("""{"t":"focus","editable":true,"kind":"email"}""") as LiveMsg.Focus
        assertTrue(focus.editable); assertEquals("email", focus.kind); assertFalse(focus.frame)

        val c = (Live.parse("""{"t":"context","handled":false,"link":"https://a.example/p","linkText":"","image":"","editable":false}""") as LiveMsg.Context).context
        assertFalse(c.handled); assertEquals("https://a.example/p", c.title); assertNull(c.image)

        assertEquals(LiveMsg.Meta(800.0, 600.0), Live.parse("""{"t":"meta","w":800,"h":600}"""))
        val rtc = """{"t":"rtc","sdp":{"type":"offer","sdp":"v=0"}}"""
        assertEquals(LiveMsg.Rtc(rtc), Live.parse(rtc))
        assertEquals(LiveMsg.Error("Tab closed"), Live.parse("""{"t":"error","text":"Tab closed"}"""))
        assertNull(Live.parse("""{"t":"nothing"}"""))
        assertNull(Live.parse("not json"))
    }

    @Test fun contextTitles() {
        assertEquals("Docs", LiveContext(false, "https://a.example", "Docs", null, false, null).title)
        assertEquals("cat.png", LiveContext(false, null, null, "https://a.example/img/cat.png?x=1", false, null).title)
        assertEquals("“" + "a".repeat(80) + "…”", LiveContext(false, null, null, null, false, "a".repeat(90)).title)
        assertEquals("Text field", LiveContext(false, null, null, null, true, null).title)
        assertTrue(LiveContext(false, null, null, null, false, null).isEmpty)
    }

    @Test fun messagesTheAppSends() {
        assertEquals(mapOf("t" to "touch", "type" to "touchStart", "points" to listOf(mapOf("x" to 10f, "y" to 20f))), Live.touch("touchStart", Pt(10f, 20f)))
        assertEquals(mapOf("t" to "touch", "type" to "touchEnd"), Live.touch("touchEnd"))
        assertEquals(mapOf("t" to "viewport", "on" to true, "w" to 412, "h" to 700, "dpr" to 2.625, "mobile" to true, "reload" to false), Live.viewport(411.6f, 700.2f, 2.625f, false))
        assertEquals(mapOf("t" to "viewport", "on" to false, "reload" to true), Live.viewport(null, null, 2f, true))
        assertEquals(mapOf("t" to "size", "ack" to true, "focus" to true, "w" to 412, "h" to 915, "dpr" to 2.0, "zoom" to 1.5), Live.size(412f, 915f, 2f, 1.5f))
        assertEquals(mapOf("t" to "nav", "url" to "example.com"), Live.nav("  example.com "))
    }

    @Test fun filesGoInPiecesUnderTheSocketsLimit() {
        val data = ByteArray(Live.PIECE * 2 + 5) { it.toByte() }
        val parts = Live.pieces("id1", "a.bin", data)
        assertEquals(3, parts.size)
        val back = parts.flatMap { java.util.Base64.getDecoder().decode(it["data"] as String).toList() }.toByteArray()
        assertTrue(data.contentEquals(back))
        assertTrue(parts.all { (it["data"] as String).length < 1024 * 1024 })
        // An empty file is still one piece (the page gets an empty file, not none).
        assertEquals(1, Live.pieces("id2", "empty.txt", ByteArray(0)).size)
    }

    @Test fun thePictureFitsTheStageAndTouchesMapToThePage() {
        // A desktop page (1280 × 800) on a phone stage (400 × 700): as wide as the stage, at the top.
        val r = Live.imageRect(1280f, 800f, 400f, 700f)
        assertEquals(Box(0f, 0f, 400f, 250f), r)
        assertEquals(Pt(640f, 400f), Live.toPage(Pt(200f, 125f), r, 1280f, 800f))
        // A tall page on a wide stage: centred sideways.
        val t = Live.imageRect(400f, 800f, 1000f, 400f)
        assertEquals(Box(400f, 0f, 200f, 400f), t)
        assertEquals(Pt(0f, 0f), Live.toPage(Pt(400f, 0f), t, 400f, 800f))
        // Nothing yet: the whole stage.
        assertEquals(Box(0f, 0f, 400f, 700f), Live.imageRect(0f, 0f, 400f, 700f))
    }

    @Test fun zoomNeverLeavesAGap() {
        val base = Box(0f, 0f, 400f, 700f)
        // 2× around the middle: the picture's corner moves up and left by half the stage.
        val o = Live.zoomAround(base, base, 1f, 2f, Pt(200f, 350f), 400f, 700f)
        assertEquals(Pt(-200f, -350f), o)
        // Pulled past an edge: clamped to it.
        val shown = Live.shown(base, 2f, Pt(100f, 100f), 400f, 700f)
        assertEquals(0f, shown.x); assertEquals(0f, shown.y)
        assertEquals(Box(-400f, -700f, 800f, 1400f), Live.shown(base, 2f, Pt(-900f, -900f), 400f, 700f))
        // A pan that runs into the edge: the rest scrolls the page.
        val (corner, rest) = Live.pan(Box(-10f, 0f, 800f, 1400f), base, 30f, 0f, 400f, 700f)
        assertEquals(Pt(0f, 0f), corner)
        assertEquals(20f, rest.x, 0.001f)
        // Not zoomed: the base itself.
        assertEquals(base, Live.shown(base, 1f, Pt(-50f, -50f), 400f, 700f))
    }

    @Test fun theKeyboardFollowsComposingText() {
        assertEquals(0 to "a", Live.diff("", "a"))
        assertEquals(0 to "lo", Live.diff("hel", "hello"))
        assertEquals(1 to "p", Live.diff("helo", "help"))  // autocorrect: back to the common start, then the new end
        assertEquals(2 to "he", Live.diff("teh", "the"))
        assertEquals(3 to "", Live.diff("abc", ""))
        assertEquals(0 to "", Live.diff("same", "same"))
    }

    @Test fun keyboardTypesFitTheField() {
        assertEquals(android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, Live.inputType("email"))
        assertEquals(android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI, Live.inputType("url"))
        assertEquals(android.text.InputType.TYPE_CLASS_PHONE, Live.inputType("tel"))
        assertEquals(android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_SIGNED or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL, Live.inputType("number"))
        assertEquals(android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS, Live.inputType("text"))
    }

    @Test fun addressesAndHosts() {
        assertEquals("", Live.addressOf("about:blank"))
        assertEquals("", Live.addressOf(null))
        assertEquals("https://a.example/", Live.addressOf("https://a.example/"))
        assertEquals("analytics.example.com", Live.hostOf("https://www.analytics.example.com/login"))
        assertNull(Live.hostOf(null))
        assertTrue(Live.same(Pt(1f, 1f), Pt(1.5f, 1.2f)))
        assertFalse(Live.same(null, Pt(1f, 1f)))
    }

    @Test fun theDemoBrowserAnswersLikeARealOne() {
        val msgs = mutableListOf<LiveMsg>()
        val pics = mutableListOf<String>()
        val d = DemoLive(DemoLive.SIGN_IN, { msgs += it }) { pics += it }
        d.start()
        // The card's page was already open in a tab: no third tab.
        assertEquals(2, d.state().tabs.size)
        assertEquals("signin", pics.last())
        d.input(mapOf("t" to "tab", "id" to "d2")); assertEquals("docs", pics.last())
        d.input(Live.nav("example.org")); assertEquals("https://example.org", d.state().url)
        d.input(mapOf("t" to "back")); assertEquals(DemoLive.DOCS, d.state().url)
        d.input(mapOf("t" to "newtab")); assertEquals(3, d.state().tabs.size); assertEquals("blank", pics.last())
        d.input(mapOf("t" to "closetab", "id" to d.state().active)); assertEquals(2, d.state().tabs.size)
        d.input(mapOf("t" to "pause", "on" to true)); assertTrue(d.state().manualPause)
        // A tap on the sign-in page's email field focuses it.
        d.input(mapOf("t" to "tab", "id" to "d1"))
        d.input(Live.touch("touchStart", Pt(200f, 250f)))
        assertEquals(LiveMsg.Focus(true, "email", false), msgs.last())
        d.input(Live.touch("touchStart", Pt(200f, 600f)))
        assertEquals(false, (msgs.last() as LiveMsg.Focus).editable)
        // A new page opens in its own tab.
        assertEquals(3, DemoLive("https://other.example", {}).state().tabs.size)
    }

    @Test fun aBareStageMeansTheVideoDidNotDraw() {
        val bare = 0xFFEBE9E3.toInt()
        assertTrue(Live.allBare(IntArray(100) { bare }, bare))
        assertTrue(Live.allBare(IntArray(100) { 0xFFECE9E2.toInt() }, bare)) // colour rounding
        assertFalse(Live.allBare(IntArray(100) { if (it == 50) 0xFFFFFFFF.toInt() else bare }, bare))
        assertFalse(Live.allBare(IntArray(0), bare))
    }
}
