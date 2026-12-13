package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Issue
import dev.taskdesk.mobile.api.TaskItem

/**
 * The Issues tab's rules (web/issues.ts, the web's Issues page web/Issues.tsx, ios/Taskdesk/Issues.swift): statuses,
 * the board's lanes, the list's order, the filters and the search. Pure, tested in IssueRulesTest.
 */
object IssueRules {
    val STATUSES = listOf("backlog", "todo", "progress", "review", "done", "canceled")
    private val NAMES = mapOf("backlog" to "Backlog", "todo" to "To do", "progress" to "Doing", "review" to "To check", "done" to "Done", "canceled" to "Won't do")
    val PRIORITIES = listOf("No priority", "Urgent", "High", "Medium", "Low")
    /** The list's sections by status: active work first (web/issues.ts LIST_ORDER); Done and Canceled fold below. */
    val LIST_ORDER = listOf("progress", "review", "todo", "backlog", "done", "canceled")
    /** The board's Done lane shows the issues done in the last 14 days, unless "Show older". */
    const val RECENT_MS = 14 * 86_400_000.0

    /** A status's name in the app's language. */
    fun name(status: String) = NAMES[status]?.let { tr(it) } ?: status.replaceFirstChar { it.uppercase() }
    /** A priority's name in the app's language. */
    fun priorityName(p: Int) = tr(PRIORITIES.getOrElse(p) { PRIORITIES[0] })
    fun closed(i: Issue) = i.status == "done" || i.status == "canceled"

    /** The board's lanes; the phone shows one at a time (segments Backlog · You · Agents · Done). */
    enum class Lane(private val en: String) {
        BACKLOG("Todo"), PEOPLE("I do it"), AGENTS("Agent does it"), DONE("Done"); // i18n-ignore (English keys; `label` translates)

        val label: String get() = tr(en)
    }

    /** web/issues.ts laneOf: Done (also canceled), Agents (an agent does it), Backlog (nobody does it yet), else the
     *  people's lane (a person does it). */
    fun laneOf(status: String, assignee: String?): Lane = when {
        status == "done" || status == "canceled" -> Lane.DONE
        assignee == "agent" -> Lane.AGENTS
        assignee.isNullOrEmpty() -> Lane.BACKLOG
        else -> Lane.PEOPLE
    }
    fun laneOf(i: Issue) = laneOf(i.status, i.assignee)

    /** web/issues.ts byPriority: urgent first by priority (none last), then the manual order (smaller first), newest first. */
    val byPriority: Comparator<Issue> = Comparator { a, b ->
        fun p(x: Issue) = if (x.priority == 0) 5 else x.priority
        p(a).compareTo(p(b)).takeIf { it != 0 } ?: a.order.compareTo(b.order).takeIf { it != 0 } ?: b.at.compareTo(a.at)
    }

    /** Last done first (web/issues.ts byDone). */
    val byDone: Comparator<Issue> = Comparator { a, b -> (b.doneAt ?: b.updatedAt).compareTo(a.doneAt ?: a.updatedAt) }

    /** The manual order of a board lane (smaller first), newest first. */
    private val manual: Comparator<Issue> = Comparator { a, b -> a.order.compareTo(b.order).takeIf { it != 0 } ?: b.at.compareTo(a.at) }

    /** How to-dos are ordered, like Linear's Display › Ordering (web/issues.ts ORDER_FIELDS, `orderSorter`); Priority by
     *  default. Each has fixed tie-breakers; the direction flips only the first key, no priority and no date stay last. */
    enum class OrderBy(private val en: String) {
        PRIORITY("Priority"), DUE("Due date"), UPDATED("Last updated"), CREATED("Last created"), STATUS("Status"), TITLE("Title"), MANUAL("Manual"); // i18n-ignore (English keys; `label` translates)

        val label: String get() = tr(en)
        /** Manual has no direction (Linear's rule). */
        val hasDirection: Boolean get() = this != MANUAL
    }

    /** web/issues.ts TIE_BREAKERS. */
    private val TIES = mapOf(
        OrderBy.PRIORITY to listOf(OrderBy.PRIORITY, OrderBy.DUE, OrderBy.UPDATED),
        OrderBy.DUE to listOf(OrderBy.DUE, OrderBy.PRIORITY, OrderBy.UPDATED),
        OrderBy.UPDATED to listOf(OrderBy.UPDATED, OrderBy.PRIORITY),
        OrderBy.CREATED to listOf(OrderBy.CREATED, OrderBy.PRIORITY),
        OrderBy.STATUS to listOf(OrderBy.STATUS, OrderBy.PRIORITY, OrderBy.DUE),
        OrderBy.TITLE to listOf(OrderBy.TITLE, OrderBy.PRIORITY),
        OrderBy.MANUAL to listOf(OrderBy.MANUAL),
    )
    private val STATUS_RANK = mapOf("progress" to 0, "review" to 1, "todo" to 2, "backlog" to 3, "done" to 4, "canceled" to 5)
    private fun missing(f: OrderBy, x: Issue) = when (f) { OrderBy.PRIORITY -> x.priority == 0; OrderBy.DUE -> x.due.isNullOrEmpty(); else -> false }
    /** One key in its natural order (urgent first, soonest first, newest first, A to Z, doing first, your order). */
    private fun field(f: OrderBy, a: Issue, b: Issue): Int = when (f) {
        OrderBy.PRIORITY -> a.priority.compareTo(b.priority)
        OrderBy.DUE -> (a.due ?: "").compareTo(b.due ?: "")
        OrderBy.UPDATED -> b.updatedAt.compareTo(a.updatedAt)
        OrderBy.CREATED -> b.at.compareTo(a.at)
        OrderBy.TITLE -> java.text.Collator.getInstance(java.util.Locale.ROOT).apply { strength = java.text.Collator.PRIMARY }.compare(a.text, b.text)
        OrderBy.STATUS -> (STATUS_RANK[a.status] ?: 9).compareTo(STATUS_RANK[b.status] ?: 9)
        OrderBy.MANUAL -> a.order.compareTo(b.order)
    }

    /** The compare of an ordering and its direction (web/issues.ts `orderSorter`): its tie-breakers, then the manual
     *  order, then newest. */
    fun sorter(o: OrderBy, desc: Boolean = false): Comparator<Issue> = Comparator { a, b ->
        for ((n, k) in TIES.getValue(o).withIndex()) {
            val ma = missing(k, a); val mb = missing(k, b)
            if (ma != mb) return@Comparator if (ma) 1 else -1
            if (ma) continue
            val c = field(k, a, b)
            if (c != 0) return@Comparator if (n == 0 && desc && o.hasDirection) -c else c
        }
        manual.compare(a, b)
    }

    /** Inside a group: open ones by `cmp`, done and "won't do" after them, last done first (web/issues.ts doneLast). */
    fun doneLast(cmp: Comparator<Issue>): Comparator<Issue> = Comparator { a, b ->
        val ca = closed(a); val cb = closed(b)
        when { ca != cb -> if (ca) 1 else -1; ca -> byDone.compare(a, b); else -> cmp.compare(a, b) }
    }

    /** One lane's issues: Done last done first, the others in the chosen ordering (Priority by default). */
    fun lane(issues: List<Issue>, lane: Lane, order: OrderBy = OrderBy.PRIORITY, desc: Boolean = false): List<Issue> {
        val items = issues.filter { laneOf(it) == lane }
        return if (lane == Lane.DONE) items.sortedWith(byDone) else items.sortedWith(sorter(order, desc))
    }

    /** Display › Grouping (web/issues.ts GROUPINGS): the list's sections and the board's columns, saved per layout. On
     *  the board "Who does it" is its classic lanes; the board has no "No grouping". */
    enum class GroupBy(private val en: String) {
        STATUS("Status"), WHO("Who does it"), PRIORITY("Priority"), LABEL("Label"), GROUP("Group"), NONE("No grouping"); // i18n-ignore (English keys; `label` translates)

        val label: String get() = tr(en)
        companion object {
            /** The groupings a layout offers. */
            fun forLayout(board: Boolean) = entries.filter { !board || it != NONE }
            /** The default of a layout: the list by status, the board by who does it (its lanes). */
            fun default(board: Boolean) = if (board) WHO else STATUS
        }
    }

    /** Groupings whose every column always shows on the board (web/issues.ts FIXED_KEYS). */
    val FIXED_KEYS = setOf(GroupBy.STATUS, GroupBy.PRIORITY)
    const val NO_LABEL = "\u0000none"
    /** What a grouping needs: who I am, the people and groups in their order, the known labels. */
    data class GroupCtx(val me: String, val people: List<String>, val groups: List<String>, val labels: List<String>)

    /** The keys an issue falls under (web/issues.ts groupKeys): a label grouping gives one per label, `NO_LABEL` without. */
    fun groupKeys(i: Issue, by: GroupBy): List<String> = when (by) {
        GroupBy.STATUS -> listOf(i.status)
        GroupBy.PRIORITY -> listOf(i.priority.toString())
        GroupBy.WHO -> listOf(i.assignee ?: "")
        GroupBy.GROUP -> listOf(i.group ?: "")
        GroupBy.LABEL -> if (i.labels.isEmpty()) listOf(NO_LABEL) else i.labels.map { it.lowercase() }.distinct()
        GroupBy.NONE -> listOf("all")
    }

    private fun keyOrder(by: GroupBy, ctx: GroupCtx, seen: List<String>): List<String> = when (by) {
        GroupBy.STATUS -> LIST_ORDER
        GroupBy.PRIORITY -> listOf("1", "2", "3", "4", "0")
        GroupBy.WHO -> (listOf("agent", ctx.me) + ctx.people + seen.filter { it.isNotEmpty() }).distinct() + ""
        GroupBy.GROUP -> (ctx.groups + seen.filter { it.isNotEmpty() }).distinct() + ""
        GroupBy.LABEL -> (ctx.labels.map { it.lowercase() } + seen.filter { it != NO_LABEL }).distinct()
            .sortedWith(java.text.Collator.getInstance(java.util.Locale.ROOT).apply { strength = java.text.Collator.PRIMARY }) + NO_LABEL
        GroupBy.NONE -> listOf("all")
    }

    /** The groups in the grouping's order, each sorted by `cmp` (Done and Won't do under status: last done first).
     *  Empty groups only with `empty` (NONE: always its one group). */
    fun groupIssues(items: List<Issue>, by: GroupBy, ctx: GroupCtx, cmp: Comparator<Issue>, empty: Boolean = false): List<Pair<String, List<Issue>>> {
        val map = LinkedHashMap<String, MutableList<Issue>>()
        for (i in items) for (k in groupKeys(i, by)) map.getOrPut(k) { mutableListOf() }.add(i)
        return keyOrder(by, ctx, map.keys.toList()).map { k ->
            k to (map[k] ?: mutableListOf()).sortedWith(if (by == GroupBy.STATUS && (k == "done" || k == "canceled")) byDone else cmp)
        }.filter { it.second.isNotEmpty() || empty || by == GroupBy.NONE }
    }

    /** A group's name and the label it shows (the label keeps its own case). */
    fun groupName(by: GroupBy, key: String, list: dev.taskdesk.mobile.api.IssueList): String = when (by) {
        GroupBy.STATUS -> name(key)
        GroupBy.PRIORITY -> priorityName(key.toIntOrNull() ?: 0)
        GroupBy.WHO -> assigneeName(key.ifEmpty { null }, list.me, list.people)
        GroupBy.GROUP -> list.groups.firstOrNull { it.id == key }?.name ?: tr("No group")
        GroupBy.LABEL -> if (key == NO_LABEL) tr("No label") else list.labels.firstOrNull { it.name.lowercase() == key }?.name ?: list.issues.flatMap { it.labels }.firstOrNull { it.lowercase() == key } ?: key
        GroupBy.NONE -> tr("To-dos")
    }

    /** Open ones always; done and won't do for 14 days (web/issues.ts recentEnough). */
    fun recentEnough(i: Issue, now: Double = System.currentTimeMillis().toDouble()) = !closed(i) || now - (i.doneAt ?: i.updatedAt) < RECENT_MS

    /** Done in the last 14 days (the Done lane without "Show older"). */
    fun recentDone(i: Issue, now: Double = System.currentTimeMillis().toDouble()) = now - (i.doneAt ?: i.updatedAt) < RECENT_MS

    /** Search (web/issues.ts matches): every word must be in the key, the title, the notes or a label. */
    fun matches(i: Issue, q: String): Boolean {
        val words = q.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return true
        val hay = "${i.key} ${i.text} ${i.notes.orEmpty()} ${i.labels.joinToString(" ")}".lowercase()
        return words.all { hay.contains(it) }
    }

    /** Who: Mine (I do it or made it, like the web's Mine), Agents (an agent does it), All. */
    enum class Who(private val en: String) {
        MINE("Mine"), AGENTS("Agents"), ALL("All"); // i18n-ignore (English keys; `label` translates)

        val label: String get() = tr(en)
    }

    /** What shows: the who filter, the group chip (null: all) and the search. */
    fun filter(issues: List<Issue>, who: Who, group: String?, query: String, me: String): List<Issue> = issues.filter { i ->
        (group == null || i.group == group) &&
            when (who) {
                Who.MINE -> i.assignee == me || i.creator == me
                Who.AGENTS -> i.assignee == "agent"
                Who.ALL -> true
            } &&
            matches(i, query)
    }

    /** The live state of the task an agent does an issue in, for its row. */
    enum class AgentState(private val en: String) {
        WORKING("Agent on it"), NEEDS("Agent needs you"), FINISHED("Agent finished"), IDLE("Agent idle"); // i18n-ignore (English keys; `text` translates)

        val text: String get() = tr(en)
    }

    fun agentState(task: TaskItem?): AgentState? = when {
        task == null -> null
        task.status == "archived" -> AgentState.FINISHED
        ViewRule.needsYou(task) -> AgentState.NEEDS
        task.busy || task.status == "working" -> AgentState.WORKING
        else -> AgentState.IDLE
    }

    /** "You", a teammate's name, "Agent" or "Nobody yet". */
    fun assigneeName(a: String?, me: String, people: List<dev.taskdesk.mobile.api.IssuePerson>): String = when {
        a.isNullOrEmpty() -> tr("Nobody yet")
        a == "agent" -> tr("Agent")
        a == me -> tr("You")
        else -> people.firstOrNull { it.id == a }?.name ?: a
    }

    /** A new issue (the + button), like the web's quick add: without group and labels it goes with `tidy`, so a small
     *  model names, files and labels it. From the You lane or Mine it is mine (Todo), else the backlog. */
    fun newIssueBody(title: String, notes: String, status: String, priority: Int, assignee: String?, group: String?, labels: List<String>, due: String? = null, remind: List<Int> = emptyList()): Map<String, Any?> = buildMap {
        put("title", title.trim())
        if (notes.isNotBlank()) put("notes", notes.trim())
        put("status", status)
        put("priority", priority)
        // "agent" is not set here: the agent's task is started after the add (Store.startAgent).
        put("assignee", assignee?.takeIf { it != "agent" })
        if (group != null) put("group", group)
        if (labels.isNotEmpty()) put("labels", labels)
        // A due date and its reminder steps (server/todos.ts sends them), as the iPhone's to-do editor.
        if (due != null) { put("due", due); if (remind.isNotEmpty()) put("remind", remind) }
        if (group == null && labels.isEmpty()) put("tidy", true)
    }
}
