package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.TaskItem

/**
 * Pinned tasks, each person's own: web/pins.ts written again here. Every case of web/pins.cases.json runs in PinsTest
 * (and on the web and the iPhone): change them together. The list shows the viewer's pins in a Pinned group on top of
 * every segment but Archive, oldest pin first, and leaves them out below. `who` is the person id ("" in single-user mode).
 */
object Pins {
    /** When `who` pinned the task (0: not). The older one-for-all `pinned` counts as the owner's pin (single-user: "").
     *  COMPAT-UNTIL 2027-07-12: the `pinned` part, for older servers with one pin for all */
    fun at(t: TaskItem, who: String): Double {
        t.pins?.get(who)?.let { if (it > 0) return it }
        val old = t.pinned
        if (old != null && old > 0 && (t.owner ?: "") == who) return old
        return 0.0
    }

    /** In `who`'s Pinned group (an archived task goes back to Archive, its pin kept for unarchive). */
    fun isPinned(t: TaskItem, who: String): Boolean = at(t, who) > 0 && t.status != "archived"

    /** The task's pins after `who` pins (`on`) or unpins it at `now`; the older `pinned` moves to the owner first. */
    fun after(t: TaskItem, who: String, on: Boolean, now: Double): Map<String, Double> {
        val pins = (t.pins ?: emptyMap()).toMutableMap()
        val owner = t.owner ?: ""
        val old = t.pinned
        if (old != null && old > 0 && (pins[owner] ?: 0.0) <= 0) pins[owner] = old
        if (on) { if ((pins[who] ?: 0.0) <= 0) pins[who] = now } else pins.remove(who)
        return pins
    }

    /** `who`'s Pinned group from `all`, oldest pin first. */
    fun group(all: List<TaskItem>, who: String): List<TaskItem> = all.filter { isPinned(it, who) }.sortedBy { at(it, who) }
}
