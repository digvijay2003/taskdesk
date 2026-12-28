package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ListDelta
import dev.taskdesk.mobile.api.TaskItem

/**
 * The list without the archive and the archive's pages (server/tasklist.ts): the same merge rules as the web
 * (web/tasksync.ts) and the iPhone (Store.mergeLoaded / mergeSome). Pure, tested in TaskListMergeTest.
 */
object TaskListMerge {
    /** The loaded list replaces the one the app has; archived tasks it loaded in pages stay, unless the list has them. */
    fun loaded(have: List<TaskItem>, loaded: List<TaskItem>): List<TaskItem> {
        val seen = HashSet<String>(loaded.size)
        val out = ArrayList<TaskItem>(loaded.size)
        for (t in loaded) if (seen.add(t.id)) out.add(t)
        for (t in have) if (t.status == "archived" && seen.add(t.id)) out.add(t)
        return out
    }

    /** The list the app has with what changed since (`ListDelta`): changed tasks in place of their copies, new ones
     *  first (the screens sort the list themselves), the gone ones out. Same rule as the iPhone (Store.applying). */
    fun applying(d: ListDelta, have: List<TaskItem>): List<TaskItem> {
        val byId = LinkedHashMap<String, TaskItem>().apply { d.changed.forEach { putIfAbsent(it.id, it) } }
        val gone = d.gone.toHashSet()
        val seen = HashSet<String>(have.size + d.changed.size)
        val kept = ArrayList<TaskItem>(have.size + d.changed.size)
        for (t in have) if (t.id !in gone && seen.add(t.id)) kept.add(byId.remove(t.id) ?: t)
        val added = d.changed.filter { byId.remove(it.id) != null && seen.add(it.id) }
        return added + kept
    }

    /** Tasks loaded on their own (a page of the archive): added, or in place of an older copy. */
    fun some(have: List<TaskItem>, got: List<TaskItem>): List<TaskItem> {
        if (got.isEmpty()) return have
        val byId = LinkedHashMap<String, TaskItem>().apply { got.forEach { putIfAbsent(it.id, it) } }
        val seen = HashSet<String>(have.size + got.size)
        val out = ArrayList<TaskItem>(have.size + got.size)
        for (t in have) if (seen.add(t.id)) {
            val g = byId.remove(t.id)
            out.add(if (g != null && g.updatedAt >= t.updatedAt) g else t)
        }
        for (g in byId.values) if (seen.add(g.id)) out.add(g)
        return out
    }
}
