package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.api.json
import dev.taskdesk.mobile.ui.listFor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The rules of web/priority.ts (web/priority.test.ts), the list order and the in-app banner. */
class PriorityTest {
    private val now = 1_000_000_000_000.0
    private fun task(id: String, priority: TaskItem.PriorityMark? = null, pending: String? = "ask", asking: Boolean = true, at: Double = now - 60_000) =
        TaskItem(id = id, title = id, pending = pending, asking = asking, updatedAt = at, priority = priority)

    @Test fun `parses priority from the task list and reads it as active until its end`() {
        val list = json.decodeFromString(kotlinx.serialization.builtins.ListSerializer(TaskItem.serializer()), """
            [{"id":"a","priority":{"at":1,"until":null}},
             {"id":"b","priority":{"at":1,"until":${(now + 60_000).toLong()}}},
             {"id":"c","priority":{"at":1,"until":${(now - 1).toLong()}}},
             {"id":"d","priority":null},
             {"id":"e"}]
        """.trimIndent())
        assertEquals(listOf(true, true, false, false, false), list.map { it.isPriority(now) })
        assertNull(list[0].priority!!.until)
        assertNull(list[3].priority)
        // Exactly at its end it is over (web: until > now).
        assertFalse(TaskItem(id = "x", priority = TaskItem.PriorityMark(1.0, now)).isPriority(now))
    }

    @Test fun `time left reads like the web`() {
        assertNull(Priority.left(task("a", TaskItem.PriorityMark(1.0, null)), now))
        assertNull(Priority.left(task("a"), now))
        assertEquals("42 min", Priority.left(task("a", TaskItem.PriorityMark(1.0, now + 42 * 60_000)), now))
        assertEquals("1 min", Priority.left(task("a", TaskItem.PriorityMark(1.0, now + 10_000)), now))
        assertEquals("0 min", Priority.left(task("a", TaskItem.PriorityMark(1.0, now - 10_000)), now))
        assertEquals("2 h", Priority.left(task("a", TaskItem.PriorityMark(1.0, now + 120 * 60_000)), now))
        assertEquals("2 h 5 min", Priority.left(task("a", TaskItem.PriorityMark(1.0, now + 125 * 60_000)), now))
    }

    @Test fun `priority first keeps the order otherwise`() {
        val on = TaskItem.PriorityMark(1.0, null)
        val gone = TaskItem.PriorityMark(1.0, now - 1)
        val list = listOf(task("a"), task("b", on), task("c", gone), task("d"), task("e", on))
        assertEquals(listOf("b", "e", "a", "c", "d"), Priority.first(list, { it }, now).map { it.id })
    }

    @Test fun `the list pins priority tasks above the rest of their segment`() {
        val on = TaskItem.PriorityMark(1.0, null)
        val tasks = listOf(
            task("new", at = now - 1_000),
            task("old-priority", on, at = now - 3_600_000),
            // Working sorts below Needs you in Active, but a priority task goes above both.
            TaskItem(id = "working-priority", status = "working", busy = true, updatedAt = now - 7_200_000, priority = on),
            task("older", at = now - 10_000),
            // Priority does not move a task into another segment.
            TaskItem(id = "archived-priority", status = "archived", pending = null, updatedAt = now, priority = on),
        )
        assertEquals(listOf("old-priority", "working-priority", "new", "older"), listFor(tasks, Segment.ACTIVE, now).map { it.second.id })
        assertEquals(listOf("archived-priority"), listFor(tasks, Segment.ARCHIVE, now).map { it.second.id })
    }

    @Test fun `toast texts`() {
        assertEquals("Priority off", Priority.toast(false, null))
        assertEquals("Priority on", Priority.toast(true, null))
        assertEquals("Priority on · 1 h", Priority.toast(true, 60))
        assertEquals("Priority on · 90 min", Priority.toast(true, 90))
    }

    @Test fun `the banner shows a priority task that just entered Needs you`() {
        val on = TaskItem.PriorityMark(1.0, null)
        val working = TaskItem(id = "p", status = "working", busy = true, updatedAt = now - 5_000, priority = on)
        val asks = task("p", on, at = now)
        // The first read only learns what waits already.
        val first = Priority.headsUp(listOf(asks), null, null, null, emptySet(), now)
        assertNull(first.show)
        // Working, then a card: the banner.
        val a = Priority.headsUp(listOf(working), null, null, null, emptySet(), now)
        assertTrue(a.keys.isEmpty())
        val b = Priority.headsUp(listOf(asks), a.keys, null, null, emptySet(), now)
        assertEquals("p", b.show?.id)
        // It stays while the task still waits, and goes when its chat is opened.
        assertEquals("p", Priority.headsUp(listOf(asks), b.keys, b.show, null, emptySet(), now).show?.id)
        assertNull(Priority.headsUp(listOf(asks), b.keys, b.show, "p", emptySet(), now).show)
        // Later hides it for this card.
        assertNull(Priority.headsUp(listOf(asks), b.keys, b.show, null, setOf(Priority.key(asks)), now).show)
        // Not for the open task, nor for a task without priority or with priority over.
        assertNull(Priority.headsUp(listOf(asks), a.keys, null, "p", emptySet(), now).show)
        assertNull(Priority.headsUp(listOf(task("q")), emptySet(), null, null, emptySet(), now).show)
        assertNull(Priority.headsUp(listOf(task("r", TaskItem.PriorityMark(1.0, now - 1))), emptySet(), null, null, emptySet(), now).show)
        // A task put off in Later is not in Needs you: no banner.
        assertNull(Priority.headsUp(listOf(asks.copy(remindAt = now + 60_000)), emptySet(), null, null, emptySet(), now).show)
    }

    /** Undo of a priority change: every case of web/priority.cases.json, as web/priority.test.ts and the iPhone's. */
    @Test fun `priority back puts back the priority before with the time it had left`() {
        val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("priority.cases.json")!!.readText()).jsonObject
        val at = file["now"]!!.jsonPrimitive.double
        val cases = file["cases"]!!.jsonArray
        assertTrue(cases.size >= 5)
        for (c in cases.map { it.jsonObject }) {
            val b = c["before"] as? JsonObject
            val before = b?.let { TaskItem.PriorityMark(it["at"]!!.jsonPrimitive.double, it["until"]?.jsonPrimitive?.doubleOrNull) }
            val back = c["back"]!!.jsonObject
            val name = c["name"]!!.jsonPrimitive.content
            assertEquals(name, Priority.Back(back["on"]!!.jsonPrimitive.boolean, back["minutes"]!!.jsonPrimitive.int), Priority.back(before, at))
        }
    }

    /** The banner while a quick answer is typed: every pop-up case of web/priority.cases.json, as the web and the iPhone. */
    @Test fun `the banner keeps the chat being answered`() {
        val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("priority.cases.json")!!.readText()).jsonObject
        val cases = file["popup"]!!.jsonArray
        assertTrue(cases.size >= 5)
        for (c in cases.map { it.jsonObject }) {
            val name = c["name"]!!.jsonPrimitive.content
            fun ids(k: String) = c[k]!!.jsonArray.map { it.jsonPrimitive.content }
            // A later letter is a newer chat.
            fun chat(id: String) = task(id, TaskItem.PriorityMark(1.0, null), at = now + id[0].code)
            val waiting = ids("waiting").map(::chat)
            val answering = c["answering"]!!.jsonPrimitive.contentOrNull?.let(::chat)
            val got = Priority.headsUp(waiting, ids("seen").map { Priority.key(chat(it)) }.toSet(), answering, null, emptySet(), now, typing = answering != null)
            assertEquals(name, c["shows"]!!.jsonPrimitive.contentOrNull, got.show?.id)
            // What is not in `keys` shows at a later read.
            assertEquals(name, ids("left"), waiting.filter { Priority.key(it) !in got.keys }.map { it.id })
        }
    }
}
