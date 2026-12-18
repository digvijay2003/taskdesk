package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ApiException
import dev.taskdesk.mobile.api.BugReportsPage
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.json
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class BugReportTest {
    private val client = mapOf("platform" to "android", "version" to "0.1.0 (1)", "device" to "Google Pixel 9, Android 16", "screen" to "1080x2400 @2.5x")

    @Before fun reset() { ErrorLog.clear(); Demo.reset() }

    @Test fun theBodyCarriesOnlyWhatIsSwitchedOn() {
        val all = BugReports.body(BugReports.Form(text = " It froze ", contact = "a@example.com"), client, listOf("e1"), "t1", "/up/shot.jpg", null)
        assertEquals("bug", all["kind"])
        assertEquals("It froze", all["text"])
        assertEquals("a@example.com", all["contact"])
        assertEquals("t1", all["task"])
        assertEquals(mapOf("system" to true, "errors" to true, "steps" to true, "screenshot" to true), all["include"])
        assertEquals(listOf("e1"), all["clientErrors"])
        assertEquals("/up/shot.jpg", all["screenshot"])
        assertEquals(client, all["client"])
        assertFalse("offer" in all)

        val off = BugReports.body(BugReports.Form(kind = "idea", errors = false, screenshot = false), client, listOf("e1"), null, "/up/shot.jpg", "r1")
        assertEquals("idea", off["kind"])
        assertFalse("contact" in off)
        assertFalse("task" in off)
        assertFalse("clientErrors" in off)
        assertFalse("screenshot" in off)
        assertEquals("r1", off["offer"])
        // Steps only with a task; no screenshot without an uploaded one.
        assertEquals(mapOf("system" to true, "errors" to false, "steps" to false, "screenshot" to false), off["include"])
        assertEquals(false, (BugReports.body(BugReports.Form(), client, emptyList(), "t1", null, null)["include"] as Map<*, *>)["screenshot"])
    }

    @Test fun sendNeedsWordsUnlessATaskOrAnOffer() {
        assertFalse(BugReports.canSend(BugReports.Form(text = "  "), null, null))
        assertTrue(BugReports.canSend(BugReports.Form(text = "x"), null, null))
        assertTrue(BugReports.canSend(BugReports.Form(), "t1", null))
        assertTrue(BugReports.canSend(BugReports.Form(), null, "r1"))
    }

    @Test fun screenshotsFitIn2000Pixels() {
        assertEquals(1080 to 2400, BugReports.fit(1080, 2400, 2400))
        assertEquals(900 to 2000, BugReports.fit(1080, 2400))
        assertEquals(2000 to 1000, BugReports.fit(4000, 2000))
        assertEquals(800 to 600, BugReports.fit(800, 600))
    }

    @Test fun clientWords() {
        assertEquals("0.1.0 (12)", BugReports.version("0.1.0", 12))
        assertEquals("Google Pixel 9, Android 16", BugReports.device("Google", "Pixel 9", "16"))
        assertEquals("samsung SM-S921B, Android 15", BugReports.device("samsung", "SM-S921B", "15"))
        assertEquals("OnePlus 12, Android 15", BugReports.device("OnePlus", "OnePlus 12", "15"))
    }

    @Test fun seeItFirstOpensTheOfferedReport() {
        assertEquals(BugReports.Open("r1", "t1"), BugReports.openOf("""{"open":"report","report":"r1","task":"t1"}"""))
        assertEquals(BugReports.Open("r1", null), BugReports.openOf("""{"open":"report","report":"r1","task":null}"""))
        assertNull(BugReports.openOf("""{"ok":true}"""))
        assertNull(BugReports.openOf("""{"open":"report"}"""))
        assertNull(BugReports.openOf("not json"))
        assertNull(BugReports.openOf(null))
    }

    @Test fun toastsAndStates() {
        assertEquals("Sent to the Dreamshift team", BugReports.toast("sent"))
        assertEquals("Kept: Dreamshift sends it when the team's server answers", BugReports.toast("kept"))
        assertEquals("Kept: Dreamshift sends it when the team's server answers", BugReports.toast(null))
        assertEquals("Waiting to send", BugReports.statusLabel("kept"))
        assertEquals("Sent", BugReports.statusLabel("sent"))
    }

    @Test fun theErrorLogKeepsTheLastTenAndCountsRepeats() {
        for (i in 1..12) ErrorLog.add("Error $i", now = 1_000L * i)
        val lines = ErrorLog.lines()
        assertEquals(10, lines.size)
        assertTrue(lines.first().endsWith("Error 3"))
        assertTrue(lines.last().endsWith("Error 12"))
        ErrorLog.add("Error 12", now = 99_000)
        ErrorLog.add("Error 12", now = 100_000)
        assertEquals(10, ErrorLog.lines().size)
        assertTrue(ErrorLog.lines().last().endsWith("Error 12 (3 times)"))
        assertTrue(ErrorLog.lines().last().startsWith("1970-01-01T00:01:40Z"))
    }

    @Test fun anErrorCarriesAShortStack() {
        ErrorLog.add("Reading chats failed\nsecond line", IllegalStateException("bad json"))
        val line = ErrorLog.lines().single()
        assertTrue(line.contains("Reading chats failed\njava.lang.IllegalStateException: bad json"))
        assertFalse(line.contains("second line"))
        assertTrue(line.lines().size <= 5)
    }

    @Test fun anyProposalKindParsesAndABugOfferNamesItsReport() {
        val events = json.decodeFromString(ListSerializer(ChatEvent.serializer()), """[
            {"id":"a1","kind":"ask","question":"Report this error to the Dreamshift team?","proposal":{"kind":"bug","report":"r1"},
             "options":[{"label":"Send report","reply":"bug-send"},{"label":"See it first","reply":"bug-look"}]},
            {"id":"a2","kind":"ask","question":"Raise?","proposal":{"kind":"budget","usd":50,"from":20}},
            {"id":"a3","kind":"ask","question":"New?","proposal":{"kind":"something-new","report":{"nested":true},"extra":[1,2]}}
        ]""")
        assertEquals("bug", events[0].proposal?.kind)
        assertEquals("r1", events[0].proposal?.reportId)
        assertEquals("bug-look", events[0].options!![1].replyText)
        assertNull(events[1].proposal?.reportId)
        assertEquals("something-new", events[2].proposal?.kind)
        assertNull(events[2].proposal?.reportId)
        // An offer is a proposal: it waits in the dock when no question is open.
        assertEquals("a1", Cards.dockOf(events.take(1), true).proposal?.id)
    }

    @Test fun theDemoKeepsReports() {
        val page0 = json.decodeFromString(BugReportsPage.serializer(), Demo.handle("/api/bug-reports", "GET", null))
        assertTrue(page0.offers)
        assertFalse(page0.sending)
        Demo.handle("/api/settings/bug-offers", "POST", """{"on":false}""")
        Demo.handle("/api/bug-reports", "POST", """{"kind":"bug","text":"It froze"}""")
        val page = json.decodeFromString(BugReportsPage.serializer(), Demo.handle("/api/bug-reports", "GET", null))
        assertFalse(page.offers)
        assertEquals("It froze", page.reports.single().text)
        assertEquals("kept", page.reports.single().status)
    }

    @Test fun gitHubNeverGetsTheScreenshot() {
        val g = BugReports.githubBody(BugReports.Form(text = "It froze"), client, listOf("e1"), "t1", "r1")
        assertFalse("screenshot" in g)
        assertEquals(false, (g["include"] as Map<*, *>)["screenshot"])
        assertEquals(true, (g["include"] as Map<*, *>)["steps"])
        assertEquals("t1", g["task"])
        assertEquals("r1", g["offer"])
        assertEquals(listOf("e1"), g["clientErrors"])
    }

    @Test fun gitHubWords() {
        val signedIn = BugReports.githubNote("example/repo", "td-alice")
        assertTrue(signedIn.startsWith("Preferred: an agent prepares a public issue in example/repo with steps to reproduce the problem"))
        assertFalse(signedIn.contains("sign in"))
        assertTrue(BugReports.githubNote(null, null).contains("in ${BugReports.REPO} "))
        assertTrue(BugReports.githubNote("example/repo", null).endsWith("It asks you to sign in to GitHub first."))
        assertEquals("Signed in as td-alice", BugReports.githubLine("td-alice"))
        assertEquals("Not signed in (the agent asks when needed)", BugReports.githubLine(null))
        assertEquals("Taken to GitHub", BugReports.statusLabel("github"))
    }

    @Test fun theNewTaskOfGitHub() {
        assertEquals("t9", BugReports.newTaskOf("""{"ok":true,"newTaskId":"t9"}"""))
        assertEquals("t8", BugReports.newTaskOf("""{"ok":true,"task":"t8"}"""))
        assertNull(BugReports.newTaskOf("""{"ok":true}"""))
        assertNull(BugReports.newTaskOf("nope"))
    }

    @Test fun pageAndRowsReadTheGitHubFields() {
        val page = json.decodeFromString(BugReportsPage.serializer(), """{"sending":true,"offers":true,"repo":"example/repo","github":"td-alice",
            "reports":[{"id":"r1","at":1,"status":"github","githubTask":"t5"}]}""")
        assertEquals("example/repo", page.repo)
        assertEquals("td-alice", page.github)
        assertEquals("t5", page.reports.single().githubTask)
        val old = json.decodeFromString(BugReportsPage.serializer(), """{"sending":true,"offers":true,"reports":[]}""")
        assertNull(old.repo)
        assertNull(old.github)
    }

    @Test fun theDemoTakesReportsToGitHub() {
        val r = Demo.handle("/api/bug-reports/github", "POST", """{"kind":"bug","text":"It froze"}""")
        val t = BugReports.newTaskOf(r)!!
        val page = json.decodeFromString(BugReportsPage.serializer(), Demo.handle("/api/bug-reports", "GET", null))
        assertEquals(BugReports.REPO, page.repo)
        assertNull(page.github)
        assertEquals("github", page.reports.first().status)
        assertEquals(t, page.reports.first().githubTask)
        assertTrue(Demo.handle("/api/tasks", "GET", null).contains("\"$t\""))
        // An offer card's "Fix it on GitHub" starts one too.
        val n = BugReports.newTaskOf(Demo.handle("/api/tasks/t1/reply", "POST", """{"text":"bug-github","askId":"a3"}"""))
        assertTrue(n != null && n != t)
    }

    /** #1417: a chat that does not load goes into the error log, and says whether it was the first load. */
    @Test fun chatLoadLogLineAndState() {
        val offline = ApiException(0, "Dreamshift is not reachable right now. Check your phone's connection.")
        val first = ChatLoad.logLine("t1", loaded = false, error = offline)
        assertTrue(first.startsWith("Chat t1 did not load (first load): "))
        val later = ChatLoad.logLine("t1", loaded = true, error = offline)
        assertTrue(later.startsWith("Chat t1 did not load: "))
        val bad = SerializationException("bad json")
        assertTrue(ChatLoad.logLine("t2", loaded = true, error = bad).startsWith("Chat t2 did not decode: "))

        assertEquals(ChatLoad.State.LOADING, ChatLoad.state(loaded = false, hasEvents = false, loadError = null))
        assertEquals(ChatLoad.State.FAILED, ChatLoad.state(loaded = false, hasEvents = false, loadError = "offline"))
        assertEquals(ChatLoad.State.CONTENT, ChatLoad.state(loaded = false, hasEvents = true, loadError = null))
        assertEquals(ChatLoad.State.CONTENT, ChatLoad.state(loaded = false, hasEvents = true, loadError = "offline"))
        assertEquals(ChatLoad.State.CONTENT, ChatLoad.state(loaded = true, hasEvents = false, loadError = null))
        assertEquals(ChatLoad.State.CONTENT, ChatLoad.state(loaded = true, hasEvents = false, loadError = "offline"))

        assertEquals("Dreamshift is not reachable right now. Check your phone's connection.", ChatLoad.errorMessage(offline))
        assertEquals("The chat did not load", ChatLoad.errorMessage(RuntimeException("")))
    }
}
