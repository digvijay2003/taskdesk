package dev.taskdesk.mobile

/** The lists of web/view.ts. */
enum class View { INPUT, WORKING, WORKFLOWS, REMINDERS, ARCHIVED }

/** What the list rule reads of a task (web/view.ts `ViewTask`). */
interface ViewTask {
    val status: String
    val busy: Boolean
    val pending: String?
    val asking: Boolean?
    val remindAt: Double?
    val hasWorkflow: Boolean
    val isBot: Boolean
}

/**
 * The list a task shows in: the rule of web/view.ts (web, Mac app, the server's push) and of `TaskItem.view` in
 * ios/Dreamshift/API.swift, written again here. Every case of web/view.cases.json runs in ViewRuleTest. Change them together.
 */
object ViewRule {
    /** The task waits for the person: an open card, or a stop not yet put away; not while its agent is at work. */
    fun needsYou(t: ViewTask): Boolean =
        t.asking == true || (!t.busy && t.status != "working" && t.pending != null && t.pending != "reply")

    fun viewOf(t: ViewTask, now: Double = System.currentTimeMillis().toDouble()): View {
        if (t.status == "archived" && !t.hasWorkflow) return View.ARCHIVED
        if (t.asking != true && (t.busy || t.status == "working")) return View.WORKING
        val remind = t.remindAt
        if (remind != null && remind > now) return View.REMINDERS
        if (needsYou(t)) return View.INPUT
        // A Bot that is not ended counts like a schedule even without routines: it wakes by itself (a scan, a message),
        // and Archive on it is Back to Bots (web/view.ts viewOf, rule 5).
        if ((t.hasWorkflow || t.isBot) && !(t.status == "input" && t.pending == "reply")) return View.WORKFLOWS
        return View.INPUT
    }

    /** A Bot between its runs is in no list, only in the Bots section (web/view.ts botAway). */
    fun botAway(t: ViewTask, now: Double, botsOn: Boolean): Boolean =
        botsOn && t.isBot && viewOf(t, now) == View.WORKFLOWS && !needsYou(t)
}

/** The four segments of the task list, like the iPhone's Active · Later · Archived · Scheduled. */
enum class Segment(private val en: String) {
    ACTIVE("Active"), WORKING("Working"), LATER("Later"), ARCHIVE("Archived"), FLOWS("Scheduled"); // i18n-ignore (English keys; `label` translates)

    /** The segment's name in the app's language. */
    val label: String get() = tr(en)

    companion object {
        /** The segments: Working is its own one only with the person's "Working as its own chip" (Active is then "Needs you"). */
        fun shown(workingChip: Boolean): List<Segment> = if (workingChip) entries else entries - WORKING

        fun label(s: Segment, workingChip: Boolean) = if (s == ACTIVE && workingChip) tr("Needs you") else s.label

        fun of(v: View, workingChip: Boolean = false): Segment = when (v) {
            View.INPUT -> ACTIVE
            View.WORKING -> if (workingChip) WORKING else ACTIVE
            View.REMINDERS -> LATER
            View.ARCHIVED -> ARCHIVE
            View.WORKFLOWS -> FLOWS
        }
    }
}
