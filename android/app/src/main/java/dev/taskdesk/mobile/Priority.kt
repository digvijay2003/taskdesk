package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.TaskItem

/**
 * Priority tasks: a task the person must not miss (an agent that watches a meeting and brings them its questions).
 * Pinned at the top of its list, marked with an amber bolt, its cards push on the "Priority chats" channel and drop in
 * as a banner while the app is open. The rules of web/priority.ts (and `TaskItem.isPriority` on the iPhone), written
 * again here and tested in PriorityTest. Change them together.
 */
object Priority {
    /** The choices of the task menu (minutes; 0 = until turned off), web PRIORITY_CHOICES. */
    data class Choice(val label: String, val minutes: Int)
    /** In the app's language (a getter: it follows a change). */
    val CHOICES get() = listOf(
        Choice(tr("Until I turn it off"), 0),
        Choice(tr("For 1 hour"), 60),
        Choice(tr("For 2 hours"), 120),
        Choice(tr("For 4 hours"), 240),
    )

    /** Priority now: set and not past its end. */
    fun isOn(p: TaskItem.PriorityMark?, now: Double): Boolean = p != null && (p.until == null || p.until > now)

    /** What Undo of a priority change calls (web `priorityBack`, every case of web/priority.cases.json): on again with the
     *  minutes it still has left (rounded up, at least 1; 0: until turned off), or off. */
    data class Back(val on: Boolean, val minutes: Int)
    fun back(before: TaskItem.PriorityMark?, now: Double): Back {
        if (before == null || (before.until != null && before.until <= now)) return Back(false, 0)
        return Back(true, before.until?.let { maxOf(1, kotlin.math.ceil((it - now) / 60_000.0).toInt()) } ?: 0)
    }

    /** Priority tasks first, the order otherwise kept (`sortedBy` is stable). */
    fun <T> first(list: List<T>, task: (T) -> TaskItem, now: Double = System.currentTimeMillis().toDouble()): List<T> =
        list.sortedBy { if (task(it).isPriority(now)) 0 else 1 }

    /** "42 min", "2 h 5 min" left, or null without an end. */
    fun left(t: TaskItem, now: Double = System.currentTimeMillis().toDouble()): String? {
        val until = t.priority?.until ?: return null
        val m = maxOf(0L, kotlin.math.ceil((until - now) / 60_000.0).toLong())
        if (m < 60) return "$m min"
        val h = m / 60
        return if (m % 60 != 0L) "$h h ${m % 60} min" else "$h h"
    }

    /** The toast after a change. */
    fun toast(on: Boolean, minutes: Int?): String = when {
        !on -> tr("Priority off")
        minutes == null || minutes <= 0 -> tr("Priority on")
        minutes % 60 == 0 -> tr("Priority on · {h} h", "h" to minutes / 60)
        else -> tr("Priority on · {n} min", "n" to minutes)
    }

    /** A priority task waiting for the person in Needs you. */
    fun waiting(t: TaskItem, now: Double): Boolean =
        t.isPriority(now) && ViewRule.viewOf(t, now) == View.INPUT && ViewRule.needsYou(t)

    /** One stay in Needs you: a new card moves the task into Needs you again, with a new `viewAt`. */
    fun key(t: TaskItem): String = t.id + "@" + (t.viewAt ?: t.updatedAt).toLong()

    /** `keys`: the waiting priority tasks now (the next read compares with them); `show`: the banner, or null. */
    data class HeadsUp(val keys: Set<String>, val show: TaskItem?)

    /**
     * The in-app banner: a priority task that entered Needs you since the last read (`before`; null on the first read,
     * which only learns what waits already, its push came before), not the open task, not put off with Later. A banner
     * already up stays while its task still waits the same way and is not opened. While the person answers in it
     * (`typing`) a newer one waits: it is left out of `keys`, so it shows once they are done.
     */
    fun headsUp(tasks: List<TaskItem>, before: Set<String>?, current: TaskItem?, open: String?, dismissed: Set<String>, now: Double, typing: Boolean = false): HeadsUp {
        val waiting = tasks.filter { waiting(it, now) }
        val keys = waiting.map(::key).toSet()
        val fresh = if (before == null) null else waiting
            .filter { key(it) !in before && it.id != open && key(it) !in dismissed }
            .maxByOrNull { it.listTime }
        val kept = current?.let { c -> waiting.firstOrNull { it.id == c.id && it.id != open && key(it) !in dismissed } }
        if (typing && kept != null) {
            return HeadsUp(waiting.filter { it.id == kept.id || before == null || key(it) in before }.map(::key).toSet(), kept)
        }
        return HeadsUp(keys, fresh ?: kept)
    }
}
