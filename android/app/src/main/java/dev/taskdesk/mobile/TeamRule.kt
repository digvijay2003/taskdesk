package dev.taskdesk.mobile

/** The people side of a task on a shared server (web/view.ts `PeopleTask`): its owner, followers and, for a Bot, its team. */
interface PeopleTask {
    val owner: String?
    val followers: List<String>?
    val isBot: Boolean
    val botTeam: List<String>?
    val botManager: String?
    /** Who a Bot's cards ask: "manager" (default) or "team". */
    val botNotify: String?
    /** The person a standing, not yet taken offer of this task goes to (task.ownerOffer, server handover.ts). */
    val offerTo: String? get() = null
}

/** Who the phone acts as (GET /api/me). Single-user Dreamshift: [SINGLE], where every task is mine. */
data class Viewer(val person: String?, val admin: Boolean = false, val multiplayer: Boolean = false) {
    /** Multiplayer only with a person (web/team.ts `setMe`). */
    val shared: Boolean get() = multiplayer && person != null

    companion object {
        val SINGLE = Viewer(null)
        fun of(me: dev.taskdesk.mobile.api.Me?): Viewer =
            if (me == null) SINGLE else Viewer(me.person, me.admin == true, me.multiplayer)
    }
}

/** Mine or Everyone (web/team.ts `Who`, the iPhone's `Store.Who`). Every app start opens on Mine. */
enum class Who(private val en: String) {
    MINE("Mine"), ALL("Everyone"); // i18n-ignore (English keys; `label` translates)

    /** The filter's name in the app's language. */
    val label: String get() = tr(en)
}

/**
 * Whose task is whose on a shared server: the rules of web/team.ts (`isMine`, `filterTasks`) and web/view.ts
 * (`follows`, `inBotTeam`, `needsPerson`), written again here. The web is the reference; TeamRuleTest runs the cases
 * of web/team.test.ts and web/view.test.ts. Change them together.
 */
object TeamRule {
    /** A task a Bot started follows the Bot's manager and team: it is theirs to watch too. */
    fun follows(t: PeopleTask, person: String): Boolean = t.followers?.contains(person) == true

    /** A teammate's task or Bot offered to me that I have not taken yet (web/view.ts `offeredTo`). */
    fun offeredTo(t: PeopleTask, person: String): Boolean = t.offerTo == person

    /** The list a task is in for me: a teammate's task offered to me is in my Needs you, wherever it is for its owner
     *  (web/view.ts `viewFor`). */
    fun <T> viewFor(t: T, v: Viewer, now: Double = System.currentTimeMillis().toDouble()): View where T : PeopleTask, T : ViewTask {
        val p = v.person
        return if (v.shared && p != null && t.owner != p && offeredTo(t, p)) View.INPUT else ViewRule.viewOf(t, now)
    }

    /** Whose Bot this is: the owner and the people on its team. */
    fun inBotTeam(t: PeopleTask, person: String): Boolean =
        t.owner == null || t.owner == person || t.botTeam?.contains(person) == true

    /**
     * Whom the task's Needs you is for: the owner (and the followers); a Bot's manager (default the owner), or with
     * notify "team" everyone on its team. Also what the badge counts (server push.ts).
     */
    fun needsPerson(t: PeopleTask, person: String): Boolean {
        val owner = t.owner
        if (!t.isBot || owner == null) return owner == null || owner == person || follows(t, person)
        if (t.botNotify == "team") return inBotTeam(t, person)
        return (t.botManager?.takeIf { it.isNotEmpty() } ?: owner) == person
    }

    /** My task (single-user: every task). A task without an owner is the admin's. */
    fun isMine(t: PeopleTask, v: Viewer): Boolean {
        if (!v.shared) return true
        val owner = t.owner
        return if (owner != null) owner == v.person else v.admin
    }

    /**
     * The list for the filter. Single-user or Everyone: all. Mine: only the tasks I own; a teammate's Bot only while it
     * is in Needs you and asks me; a task offered to me until I take it. A task I only follow stays out of Mine (it shows
     * under Everyone).
     */
    fun <T> filter(tasks: List<T>, who: Who, v: Viewer, now: Double = System.currentTimeMillis().toDouble()): List<T>
        where T : PeopleTask, T : ViewTask {
        if (!v.shared || who == Who.ALL) return tasks
        val p = v.person!!
        // A handover offered to me shows in Mine too: the task is still its old owner's until I take it over.
        return tasks.filter { offeredTo(it, p) || if (it.isBot && ViewRule.viewOf(it, now) == View.INPUT) needsPerson(it, p) else isMine(it, v) }
    }

    /** The tasks in Needs you that wait for me: the badge on the Tasks tab (server push.ts badge count). */
    fun <T> needsMe(tasks: List<T>, v: Viewer, now: Double = System.currentTimeMillis().toDouble()): List<T>
        where T : PeopleTask, T : ViewTask =
        tasks.filter { (v.shared && v.person != null && it.owner != v.person && offeredTo(it, v.person)) || (ViewRule.viewOf(it, now) == View.INPUT && (!v.shared || needsPerson(it, v.person!!))) }
}
