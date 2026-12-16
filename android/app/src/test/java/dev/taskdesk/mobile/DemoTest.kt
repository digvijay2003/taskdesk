package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.IssueList
import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.api.TodosPage
import dev.taskdesk.mobile.api.json
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class DemoTest {
    private fun tasks() = json.decodeFromString(ListSerializer(TaskItem.serializer()), Demo.handle("/api/tasks", "GET", null))
    private fun events(id: String) = json.decodeFromString(ListSerializer(ChatEvent.serializer()), Demo.handle("/api/tasks/$id/events", "GET", null))

    @Before fun reset() = Demo.reset()

    @Test fun projectsGroupTheList() {
        val info = json.decodeFromString(ProjectsInfo.serializer(), Demo.handle("/api/projects", "GET", null))
        org.junit.Assert.assertTrue(Projects.showsProjects(info))
        val launch = json.decodeFromString(ListSerializer(TaskItem.serializer()), Demo.handle("/api/tasks?project=p-launch", "GET", null))
        org.junit.Assert.assertTrue(launch.isNotEmpty() && launch.all { info.taskProjects[it.id] == "p-launch" })
        val sections = Projects.projectSections(tasks(), info, emptyList(), true)
        org.junit.Assert.assertEquals(listOf("p-launch", "p-company", null), sections.map { it.projectId })
    }

    @Test fun samplesDecodeLikeTheServersJson() {
        val list = tasks()
        assertEquals(15, list.size)
        // A task that waits for room (Start now) and a reply with a quote (web/quote.ts).
        assertEquals("the server is busy and your computer is offline", list.first { it.id == "t10" }.placeWait?.reason)
        assertEquals("No, admin keys stay unlimited.", Quotes.split(events("t5").last().text.orEmpty()).second)
        // The sign-in card opens the demo's server browser on its page.
        assertEquals(DemoLive.SIGN_IN, events("t9").first { it.kind == "ask" }.browser)
        // The bank's ID page: a step only a person can do, in the same live view.
        assertEquals(DemoLive.IDENTITY, events("t13").first { it.kind == "ask" }.browser)
        assertEquals("identity", DemoLive.page(DemoLive.IDENTITY).picture)
        assertTrue(Demo.handle("/api/browser", "GET", null).contains("\"enabled\":true"))
        assertEquals("ask", list.first { it.id == "t1" }.pending)
        assertTrue(events("t1").any { it.kind == "ask" })
        assertEquals(7, json.decodeFromString(TodosPage.serializer(), Demo.handle("/api/todos", "GET", null)).todos.size)
    }

    @Test fun botSheetAndNewTaskAndGroups() {
        // The Bot: its stats, a routine paused and resumed, its settings changed.
        val bots = json.decodeFromString(ListSerializer(dev.taskdesk.mobile.api.BotStats.serializer()), Demo.handle("/api/bots", "GET", null))
        assertEquals("Scout", bots.single { it.id == "b1" }.bot.name)
        Demo.handle("/api/tasks/b1/resume-job", "POST", "{\"jobId\":\"bj2\"}")
        assertEquals(null, tasks().first { it.id == "b1" }.workflow!!.jobs.first { it.id == "bj2" }.paused)
        Demo.handle("/api/tasks/b1/bot", "POST", "{\"name\":\"Finder\",\"budget\":80}")
        assertEquals(80.0, json.decodeFromString(ListSerializer(dev.taskdesk.mobile.api.BotStats.serializer()), Demo.handle("/api/bots", "GET", null)).single { it.id == "b1" }.bot.budget, 0.0)
        // New task with the app's own id: the same id comes back.
        Demo.handle("/api/tasks", "POST", "{\"id\":\"abcdef12\",\"prompt\":\"Hello\",\"cwd\":\"auto\"}")
        assertTrue(tasks().any { it.id == "abcdef12" })
        // A new to-do group, then removed.
        val g = json.decodeFromString(dev.taskdesk.mobile.api.TodoGroup.serializer(), Demo.handle("/api/todos/groups", "POST", "{\"name\":\"Trips\"}"))
        assertEquals("Trips", g.name)
        Demo.handle("/api/todos/groups/${g.id}", "DELETE", null)
        assertFalse(json.decodeFromString(TodosPage.serializer(), Demo.handle("/api/todos", "GET", null)).groups.any { it.id == g.id })
        // A done card's to-do ticked and unticked moves between the lists.
        Demo.handle("/api/tasks/t2/todo", "POST", "{\"index\":1,\"done\":false}")
        assertEquals(listOf(0, 1), tasks().first { it.id == "t2" }.openTodos!!.map { it.i })
    }

    @Test fun takeoverOfferForTheDemoPerson() {
        // Bob's Bot is offered to the demo person: the card is theirs, the sheet has its team and company.
        val t = tasks().first { it.id == "b2" }
        assertEquals("demo", t.ownerOffer?.to)
        val card = events("b2").first { it.kind == "ask" }
        assertTrue(Cards.proposalShown(card.proposal, "demo"))
        assertEquals("demo", Cards.dockOf(events("b2"), true, "demo").proposal?.proposal?.to)
        val bots = json.decodeFromString(ListSerializer(dev.taskdesk.mobile.api.BotStats.serializer()), Demo.handle("/api/bots", "GET", null))
        assertEquals("Acme", bots.single { it.id == "b1" }.bot.company)
        assertEquals(listOf("td-bob"), bots.single { it.id == "b1" }.bot.team)
        // Take it over: the owner changes, the offer and the card end.
        Demo.handle("/api/tasks/b2/reply", "POST", "{\"text\":\"takeover-yes\",\"askId\":\"${card.id}\"}")
        assertEquals("demo", tasks().first { it.id == "b2" }.owner)
        assertEquals(null, tasks().first { it.id == "b2" }.ownerOffer)
        assertEquals(null, Cards.dockOf(events("b2"), true, "demo").card)
        // The owner offers Scout to Bob, then takes it back.
        Demo.handle("/api/tasks/b1/bot", "POST", "{\"owner\":\"td-bob\",\"company\":\"Beta\"}")
        assertEquals("td-bob", tasks().first { it.id == "b1" }.ownerOffer?.to)
        Demo.handle("/api/tasks/b1/bot", "POST", "{\"owner\":\"demo\"}")
        assertEquals(null, tasks().first { it.id == "b1" }.ownerOffer)
    }

    @Test fun cardPaymentAsksOnceItsChatOpens() {
        fun page() = json.decodeFromString(dev.taskdesk.mobile.vault.VaultPage.serializer(), Demo.handle("/api/vault?platform=android", "GET", null))
        assertTrue(page().logins!!.grants.isEmpty())
        events("t12")
        val g = page().logins!!.grants.single()
        assertEquals("pending", g.state)
        assertEquals("card", g.kind)
        // The popup draws the request from its signed text: it must read as this request.
        val shown = g.shown!!
        assertEquals("4242", shown.items!!.single().last4)
        assertEquals("$12.00", shown.card!!.amount)
        assertFalse(dev.taskdesk.mobile.vault.Approve.loginCannotShow(g))
        Demo.handle("/api/vault/logins/${g.id}/approve", "POST", "{\"rev\":1}")
        assertEquals("active", page().logins!!.grants.single().state)
        assertTrue(events("t12").last().text.orEmpty().startsWith("Paid"))
        assertEquals("done", tasks().first { it.id == "t12" }.pending)
    }

    @Test fun startNowStartsAWaitingTask() {
        Demo.handle("/api/tasks/t10/start-now", "POST", "{}")
        val t = tasks().first { it.id == "t10" }
        assertEquals(null, t.placeWait)
        assertTrue(t.busy)
    }

    @Test fun aQuestionOnACardIsAnsweredInTheCard() {
        Demo.answerMs = 0
        try {
            Demo.handle("/api/tasks/t1/explain", "POST", """{"cardId":"a3","index":0}""")
            val q = events("t1").first { it.id == "a3" }.qa.orEmpty().single()
            assertEquals("Explain \"US · Virginia (Recommended)\" before I decide.", q.q)
            assertEquals(0, q.option)
            assertTrue(q.a.orEmpty().startsWith("Option 1, in more detail"))
            assertTrue("no chat message", events("t1").none { it.kind == "assistant" && it.text.orEmpty().startsWith("In the demo nothing runs") })
            assertEquals(null, events("t1").first { it.id == "a3" }.answered)
        } finally { Demo.answerMs = 2_500L }
    }

    @Test fun aReplySetsTheTaskToWork() {
        Demo.handle("/api/tasks/t1/reply", "POST", """{"text":"EU","mode":"continue","askId":"a3"}""")
        val t = tasks().first { it.id == "t1" }
        assertTrue(t.busy)
        assertEquals("EU", events("t1").last().text)
    }

    @Test fun archiveAndNewTask() {
        Demo.handle("/api/tasks/t2/archive", "POST", "{}")
        assertEquals("archived", tasks().first { it.id == "t2" }.status)
        Demo.handle("/api/tasks", "POST", """{"prompt":"Write the release notes","cwd":"/home/alice/Source/docs"}""")
        assertEquals("Write the release notes", tasks().first().title)
        assertFalse(Pairing.demo.baseUrl.isEmpty())
        assertTrue(Pairing.demo.isDemo)
    }

    /** web/demo.json, the samples every app shares. */
    private fun shared() = json.parseToJsonElement(javaClass.classLoader!!.getResourceAsStream("demo.json")!!.use { it.bufferedReader().readText() }).jsonObject
    private fun ids(k: String) = shared()[k]!!.jsonArray.map { it.jsonObject["id"]!!.jsonPrimitive.content to (it.jsonObject["title"] ?: it.jsonObject["text"])!!.jsonPrimitive.content }

    @Test fun theSharedSamplesComeFromWebDemoJson() {
        val list = tasks()
        for ((id, title) in ids("tasks")) assertEquals(title, list.firstOrNull { it.id == id }?.title)
        val todos = json.decodeFromString(TodosPage.serializer(), Demo.handle("/api/todos", "GET", null))
        assertEquals(ids("todos"), todos.todos.map { it.id to it.text })
        assertEquals(shared()["todoGroups"]!!.jsonArray.map { it.jsonObject["id"]!!.jsonPrimitive.content }, todos.groups.map { it.id })
        val issues = json.decodeFromString(IssueList.serializer(), Demo.handle("/api/issues", "GET", null))
        assertEquals(ids("issues"), issues.issues.map { it.id to it.text })
        // The person: "mine" are the issues assigned to them.
        assertEquals("demo", issues.me)
        assertTrue(IssueRules.filter(issues.issues, IssueRules.Who.MINE, null, "", issues.me).isNotEmpty())
        // The shared events, e.g. t2's assistant message, and the working timers.
        assertTrue(events("t2").any { it.id == "c2" && it.kind == "assistant" })
        assertTrue(list.first { it.id == "t4" }.busy)
        // Relative times became real ones: none of the file's keys reach the app.
        for (path in listOf("/api/tasks", "/api/todos", "/api/issues")) {
            val text = Demo.handle(path, "GET", null)
            for (k in listOf("ago", "remindInDays", "pinnedAgo", "dueInDays", "dueTime", "doneAgo", "folder")) assertFalse("$k in $path", text.contains("\"$k\""))
        }
        val t7 = list.first { it.id == "t7" }
        assertTrue((t7.remindAt ?: 0.0) > System.currentTimeMillis())
        assertEquals(java.time.LocalDate.now().toString() + "T17:00", todos.todos.first { it.id == "o1" }.due)
        assertEquals("/home/alice/Source/api", list.first { it.id == "t1" }.cwd)
    }
}
