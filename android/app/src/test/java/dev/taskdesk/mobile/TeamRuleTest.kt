package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.TaskItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The cases of web/team.test.ts (`isMine`, `filterTasks`) and web/view.test.ts (`needsPerson`, `inBotTeam`). */
class TeamRuleTest {
    private val ana = Viewer("ana", admin = true, multiplayer = true)
    private val ben = Viewer("ben", admin = false, multiplayer = true)

    private fun task(id: String, owner: String? = null, status: String = "input", followers: List<String>? = null, pending: String? = null, asking: Boolean? = null) =
        TaskItem(id = id, owner = owner, status = status, followers = followers, pending = pending, asking = asking)
    private fun bot(id: String, owner: String?, team: List<String> = emptyList(), manager: String? = null, notify: String? = null, status: String = "working", asking: Boolean? = null) =
        TaskItem(id = id, owner = owner, status = status, asking = asking, pending = if (asking == true) "ask" else null,
            bot = TaskItem.BotRef(id, team, manager, notify))

    @Test
    fun mineKeepsATaskOfferedToMe() {
        fun offer(to: String, taken: Boolean? = null) = TaskItem.OwnerOffer(to = to, from = "ana", at = 1.0, taken = taken)
        val list = listOf(
            task("b", "ben"),
            task("o", "ana").copy(ownerOffer = offer("ben")),
            task("p", "ana").copy(ownerOffer = offer("ana")),
            task("q", "ana", status = "working").copy(ownerOffer = offer("ben", taken = true)),
            bot("r", "ana", listOf("ben")).copy(ownerOffer = offer("ben")),
        )
        assertEquals(listOf("b", "o", "r"), TeamRule.filter(list, Who.MINE, ben).map { it.id })
        assertEquals("the owner still sees it in Mine", listOf("o", "p", "q", "r"), TeamRule.filter(list, Who.MINE, ana).map { it.id })
    }

    @Test
    fun offeredToMeIsInMyNeedsYou() {
        val offered = task("o", "ana", status = "archived").copy(ownerOffer = TaskItem.OwnerOffer(to = "ben", at = 1.0))
        assertEquals(View.INPUT, TeamRule.viewFor(offered, ben))
        assertEquals(View.ARCHIVED, TeamRule.viewFor(offered, ana))
        assertEquals(View.ARCHIVED, TeamRule.viewFor(offered.copy(ownerOffer = TaskItem.OwnerOffer(to = "ben", at = 1.0, taken = true)), ben))
        assertEquals(View.ARCHIVED, TeamRule.viewFor(offered, Viewer.SINGLE))
    }

    @Test
    fun singleUserEverythingIsMine() {
        val list = listOf(task("a", "ana"), task("b", "ben"), task("c"))
        assertTrue(TeamRule.isMine(task("a", "ben"), Viewer.SINGLE))
        assertEquals(list, TeamRule.filter(list, Who.MINE, Viewer.SINGLE))
        // A server without people.json, or /api/me not yet in: the same.
        assertEquals(list, TeamRule.filter(list, Who.MINE, Viewer.of(null)))
        assertEquals(list, TeamRule.filter(list, Who.MINE, Viewer(null, multiplayer = true)))
    }

    @Test
    fun ownerlessTaskIsTheAdmins() {
        assertFalse(TeamRule.isMine(task("old"), ben))
        assertTrue(TeamRule.isMine(task("old"), ana))
        assertTrue(TeamRule.isMine(task("a", "ben"), ben))
        assertFalse(TeamRule.isMine(task("a", "ana"), ben))
    }

    @Test
    fun mineKeepsMyTasksEveryoneKeepsAll() {
        val list = listOf(task("a", "ana"), task("b", "ben"), task("c", "ben"))
        assertEquals(listOf("b", "c"), TeamRule.filter(list, Who.MINE, ben).map { it.id })
        assertEquals(listOf("a", "b", "c"), TeamRule.filter(list, Who.ALL, ben).map { it.id })
        // A task a Bot of Ana started, managed by Ben: Ben follows it, but it is not in his Mine (only in Everyone).
        val followed = task("d", "ana", followers = listOf("ben"))
        assertEquals(listOf("b", "c"), TeamRule.filter(list + followed, Who.MINE, ben).map { it.id })
        assertEquals(listOf("a", "b", "c", "d"), TeamRule.filter(list + followed, Who.ALL, ben).map { it.id })
        val asks = task("d", "ana", followers = listOf("ben"), pending = "ask", asking = true)
        assertEquals("also when it asks", listOf("b", "c"), TeamRule.filter(list + asks, Who.MINE, ben).map { it.id })
        assertFalse("following gives no owner rights", TeamRule.isMine(followed, ben))
    }

    @Test
    fun mineKeepsATeammatesBotOnlyWhenItAsksMe() {
        val list = listOf(task("a", "ana", "working"), task("b", "ben", "working"), bot("x", "ana", listOf("ben")), bot("y", "ana"), bot("z", "ben"))
        assertEquals(listOf("b", "z"), TeamRule.filter(list, Who.MINE, ben).map { it.id })
        assertEquals(listOf("a", "b", "x", "y", "z"), TeamRule.filter(list, Who.ALL, ben).map { it.id })
        // Ana's Bot asks its team: in Ben's Mine while it waits in Needs you.
        val asksTeam = bot("t", "ana", listOf("ben"), notify = "team", status = "input", asking = true)
        val asksAna = bot("u", "ana", listOf("ben"), status = "input", asking = true)
        val managedByBen = bot("m", "ana", manager = "ben", status = "input", asking = true)
        assertEquals(listOf("t", "m"), TeamRule.filter(listOf(asksTeam, asksAna, managedByBen), Who.MINE, ben).map { it.id })
    }

    @Test
    fun needsPerson() {
        val plain = task("p", "tim")
        assertTrue(TeamRule.needsPerson(plain, "tim"))
        assertFalse(TeamRule.needsPerson(plain, "janik"))
        assertTrue(TeamRule.needsPerson(task("o"), "janik"))
        assertTrue(TeamRule.needsPerson(task("f", "tim", followers = listOf("janik")), "janik"))
        val b = bot("b", "tim", listOf("janik"))
        assertTrue("default manager: the owner", TeamRule.needsPerson(b, "tim"))
        assertFalse(TeamRule.needsPerson(b, "janik"))
        assertTrue(TeamRule.inBotTeam(b, "janik"))
        assertFalse(TeamRule.inBotTeam(b, "nina"))
        val managed = bot("m", "tim", listOf("janik"), manager = "janik")
        assertTrue(TeamRule.needsPerson(managed, "janik"))
        assertFalse("the owner is not asked when someone else manages it", TeamRule.needsPerson(managed, "tim"))
        val team = bot("t", "tim", listOf("janik"), notify = "team")
        assertTrue(TeamRule.needsPerson(team, "janik"))
        assertTrue(TeamRule.needsPerson(team, "tim"))
        assertFalse(TeamRule.needsPerson(team, "nina"))
    }

    @Test
    fun badgeCountsOnlyWhatWaitsForMe() {
        val list = listOf(
            task("mine", "ben", pending = "ask", asking = true),
            task("theirs", "ana", pending = "ask", asking = true),
            bot("asksAna", "ana", listOf("ben"), status = "input", asking = true),
            bot("asksTeam", "ana", listOf("ben"), notify = "team", status = "input", asking = true),
            task("working", "ben", "working"),
        )
        assertEquals(listOf("mine", "asksTeam"), TeamRule.needsMe(list, ben).map { it.id })
        assertEquals(4, TeamRule.needsMe(list, Viewer.SINGLE).size)
    }
}
