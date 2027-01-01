package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.Place
import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.api.VoiceMeta
import dev.taskdesk.mobile.ui.ChatMenu
import dev.taskdesk.mobile.ui.Paste
import dev.taskdesk.mobile.ui.rowActionsOf
import dev.taskdesk.mobile.ui.sectionsOf
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime

/** The task list's sections and swipes, the chat menu's rules, drafts and the voice outbox (the iPhone's behavior). */
class ListChatTest {
    private fun task(id: String, vararg f: Pair<String, Any?>): TaskItem {
        val m = f.toMap()
        return TaskItem(
            id, status = m["status"] as? String ?: "input", busy = m["busy"] == true, remindAt = m["remindAt"] as? Double,
            provider = m["provider"] as? String, incognito = m["incognito"] as? Boolean, place = m["place"] as? String,
            workflow = if (m["workflow"] == true) TaskItem.Workflow(listOf(TaskItem.Workflow.Job("0 3 * * *"))) else null,
            bot = if (m["bot"] == true) TaskItem.BotRef(name = "Bot") else null, channel = m["channel"] as? String,
        )
    }

    @Test fun activeSplitsNeedsAndWorking() {
        val needs = View.INPUT to task("a")
        val working = View.WORKING to task("b", "status" to "working", "busy" to true)
        val s = sectionsOf(listOf(needs, working), Segment.ACTIVE)
        assertEquals(listOf("Needs you · 1", "Working · 1"), s.map { it.head })
        assertEquals(listOf("a"), s[0].rows.map { it.second.id })
        // Nothing working: one plain list, no head.
        assertEquals(listOf<String?>(null), sectionsOf(listOf(needs), Segment.ACTIVE).map { it.head })
        // Only working: the Needs head says 0 (the screen writes "Nothing needs you." under it).
        assertEquals("Needs you · 0", sectionsOf(listOf(working), Segment.ACTIVE)[0].head)
        // Other segments never split.
        assertEquals(1, sectionsOf(listOf(needs, working), Segment.LATER).size)
    }

    @Test fun rowSwipes() {
        val now = 1_000_000.0
        assertEquals("archive" to "Archive", rowActionsOf(task("a"), now).trailing)
        assertEquals("remind" to "Remind 1h", rowActionsOf(task("a"), now).leading)
        assertEquals("archive" to "To Scheduled", rowActionsOf(task("a", "workflow" to true), now).trailing)
        // A Bot's Archive is Back to Bots, with or without routines (web/view.ts archiveKey); a messenger chat is archived.
        assertEquals("archive" to "Back to Bots", rowActionsOf(task("a", "bot" to true), now).trailing)
        assertEquals("archive" to "Back to Bots", rowActionsOf(task("a", "bot" to true, "workflow" to true), now).trailing)
        assertEquals("archive" to "Archive", rowActionsOf(task("a", "bot" to true, "channel" to "whatsapp"), now).trailing)
        assertEquals("unremind" to "Unremind", rowActionsOf(task("a", "remindAt" to now + 1), now).leading)
        val archived = rowActionsOf(task("a", "status" to "archived"), now)
        assertEquals("unarchive" to "Unarchive", archived.trailing)
        assertNull(archived.leading)
    }

    @Test fun compactOnlyForAnIdleClaudeSession() {
        assertTrue(ChatMenu.compacts(task("a")))
        assertTrue(ChatMenu.compacts(task("a", "provider" to "claude")))
        assertTrue(ChatMenu.compacts(task("a", "provider" to "codex")))
        assertFalse(ChatMenu.compacts(task("a", "incognito" to true)))
        assertFalse(ChatMenu.compacts(task("a", "busy" to true)))
        assertFalse(ChatMenu.compacts(task("a", "status" to "working")))
    }

    @Test fun stopWhileBusyOrWorking() {
        assertTrue(ChatMenu.stops(task("a", "busy" to true)))
        // A voice message being transcribed: working, no turn yet (#1357).
        assertTrue(ChatMenu.stops(task("a", "status" to "working", "busy" to false)))
        assertFalse(ChatMenu.stops(task("a")))
        assertFalse(ChatMenu.stops(task("a", "status" to "archived")))
    }

    @Test fun runsOnListsRealPlacesWhenThereIsAChoice() {
        val auto = Place("auto", "Auto", default = true)
        val here = Place("mac", "This server")
        val laptop = Place("laptop", "Your computer")
        assertEquals(listOf("mac", "laptop"), ChatMenu.placesFor(task("a"), listOf(auto, here, laptop)).map { it.id })
        assertTrue(ChatMenu.placesFor(task("a"), listOf(auto, here)).isEmpty())
        assertTrue(ChatMenu.placesFor(task("a", "incognito" to true), listOf(auto, here, laptop)).isEmpty())
        assertEquals("mac", ChatMenu.current(task("a")))
        assertEquals("laptop", ChatMenu.current(task("a", "place" to "laptop")))
    }

    @Test fun botTiles() {
        val b = BotStats(id = "t", spent = 12.5, budget = 50.0, shipped = 1, working = true,
            bot = BotStats.Info(name = "Scribe", metric = BotStats.Metric("4 notes this week", 1.0)))
        assertEquals(listOf("Outcome" to "4 notes this week", "Shipped" to "1 PR", "Spend" to "$12.50 / $50", "Next" to "now"),
            ChatMenu.tiles(b).map { it.label to it.value })
        val over = b.copy(budgetState = "over", working = false, nextWake = null, shipped = 2)
        val tiles = ChatMenu.tiles(over)
        assertTrue(tiles[2].warn)
        assertEquals("2 PRs", tiles[1].value)
        assertEquals("none", tiles[3].value)
        assertEquals("$3", ChatMenu.tiles(BotStats(spent = 3.0)).first { it.label == "Spend" }.value)
    }

    @Test fun remindAtTakesTheDayInThePhonesZone() {
        val zone = ZoneId.of("Europe/Berlin")
        val day = LocalDate.of(2026, 12, 9).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
        assertEquals(ZonedDateTime.of(2026, 12, 9, 14, 30, 0, 0, zone).toInstant().toEpochMilli(), RemindTimes.at(day, 14, 30, zone))
        // A zone behind UTC keeps the same calendar day.
        val ny = ZoneId.of("America/New_York")
        assertEquals(ZonedDateTime.of(2026, 12, 9, 8, 0, 0, 0, ny).toInstant().toEpochMilli(), RemindTimes.at(day, 8, 0, ny))
    }

    /** A text that comes back into the box: every case of web/draftmerge.cases.json (the test resources include web/),
     *  the cases web/draftmerge.test.ts and the iPhone's DraftBoxTests run too. */
    @Test fun draftMerge() {
        val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("draftmerge.cases.json")!!.readText()).jsonObject
        val cases = file["cases"]!!.jsonArray.map { it.jsonObject }
        assertTrue(cases.size > 10)
        for (c in cases) {
            fun s(k: String) = c[k]!!.jsonPrimitive.content
            assertEquals(s("name"), c["holds"]!!.jsonPrimitive.boolean, Drafts.holds(s("box"), s("back")))
            assertEquals(s("name"), s("want"), Drafts.merge(s("back"), s("box")))
        }
    }

    @Test fun outboxRestoreAndSettle() {
        fun item(id: String, vararg f: Pair<String, Any?>): VoiceOutbox.Item {
            val m = f.toMap()
            return VoiceOutbox.Item(id, m["task"] as? String ?: "t", "$id.wav", voiceId = m["voiceId"] as? String,
                sent = m["sent"] == true, failed = m["failed"] as? String)
        }
        val list = listOf(item("1", "sent" to true), item("2"), item("3", "failed" to "offline"), item("4"), item("5", "voiceId" to "v5"))
        val back = VoiceOutbox.restored(list) { it.id != "4" }
        assertEquals(listOf("2", "3", "5"), back.map { it.id })
        assertEquals("the app closed before it went out.", back[0].failed)
        assertEquals("offline", back[1].failed)

        val waiting = listOf(item("a", "voiceId" to "v1"), item("b", "voiceId" to "v2"), item("c", "voiceId" to "v1", "task" to "other"))
        val ev = listOf(ChatEvent("e1", kind = "user", voice = VoiceMeta(id = "v1")))
        assertEquals(listOf("b", "c"), VoiceOutbox.settled(waiting, "t", ev).map { it.id })
        assertEquals(waiting, VoiceOutbox.settled(waiting, "t", emptyList()))

        assertEquals(1.0, VoiceOutbox.seconds(ByteArray(44 + 32_000)), 0.0)
        assertEquals(0.0, VoiceOutbox.seconds(ByteArray(10)), 0.0)
    }

    @Test fun pastedTypes() {
        assertTrue(Paste.isFileType("image/png"))
        assertTrue(Paste.isFileType("application/pdf"))
        assertFalse(Paste.isFileType("text/plain"))
        assertFalse(Paste.isFileType("text/html"))
    }
}
