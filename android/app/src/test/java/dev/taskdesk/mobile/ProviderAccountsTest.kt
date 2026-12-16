package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.AccountUsage
import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.api.json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** One provider per agent (server/providers.ts baseIdOf, foldAccounts): a task on one of an agent's accounts shows as
 *  the agent, the accounts decode under it, and Use first builds the order the server takes. The iPhone's
 *  ProviderAccountsTests has the same cases. */
class ProviderAccountsTest {
    private fun provider(id: String, kind: String, email: String? = null) = ProviderUsage(id = id, kind = kind, name = id, email = email, ready = true, status = "ok")

    private val codex = provider("codex", "codex").copy(
        accounts = listOf(provider("codex", "codex", "a@example.com"), provider("codex-3", "codex", "b@example.com")),
        accountIds = listOf("codex", "codex-3"),
    )

    @Test fun agentOfAnAccount() {
        val list = listOf(provider("claude", "claude"), codex, provider("openrouter", "openrouter"))
        assertEquals("codex", ProviderUsage.agentOf("codex-3", list)?.id)
        assertEquals("codex", ProviderUsage.agentId("codex-3", list))
        assertEquals("codex", ProviderUsage.agentId("codex", list))
        assertEquals("openrouter", ProviderUsage.agentId("openrouter", list))
        // Not here (yet): the id itself, no agent.
        assertNull(ProviderUsage.agentOf("antigravity-2", list))
        assertEquals("antigravity-2", ProviderUsage.agentId("antigravity-2", list))
    }

    @Test fun pickerShowsTheAgent() {
        val list = listOf(codex)
        assertEquals(ModelRows.Pick("codex", "gpt-5"), dev.taskdesk.mobile.ui.agentPick(ModelRows.Pick("codex-3", "gpt-5"), list))
        assertEquals(ModelRows.Pick("auto", "auto"), dev.taskdesk.mobile.ui.agentPick(ModelRows.Pick("auto", "auto"), list))
        assertEquals(ModelRows.Pick("", ""), dev.taskdesk.mobile.ui.agentPick(ModelRows.Pick("", ""), list))
    }

    @Test fun decodesAccountsUnderTheAgent() {
        val p = json.decodeFromString(ProviderUsage.serializer(), """
            {"id":"codex","kind":"codex","name":"OpenAI Codex","ready":true,"status":"Ready","accountIds":["codex","codex-2"],
             "accountOrder":["codex-2"],
             "accounts":[{"id":"codex-2","kind":"codex","name":"OpenAI Codex 2","ready":true,"status":"Ready","email":"b@example.com",
                          "usage":[{"group":"Codex","window":"5h","pct":12}]},
                         {"id":"codex","kind":"codex","name":"OpenAI Codex","ready":false,"status":"Signed out","limitedUntil":5}]}
        """.trimIndent())
        assertEquals(listOf("codex", "codex-2"), p.accountIds)
        assertEquals(listOf("codex-2", "codex"), p.accountList.map { it.id })
        assertEquals(12.0, p.accountList[0].usage?.first()?.pct ?: 0.0, 0.0)
        assertEquals(5.0, p.accountList[1].limitedUntil ?: 0.0, 0.0)
        val one = json.decodeFromString(ProviderUsage.serializer(), """{"id":"x","kind":"codex","name":"X","ready":true,"status":""}""")
        assertTrue(one.accountList.isEmpty())
    }

    @Test fun useFirstOrderAndMenus() {
        val agent = codex.copy(accountOrder = listOf("codex", "gone"))
        assertEquals(listOf("codex-3", "codex"), ProviderMenu.useFirstOrder(agent, "codex-3", null))
        val v = AccountMenu.Viewer(false, null, false)
        // No card of the agent: each account row carries Move up / down, Use first and the agent's items.
        val second = ProviderMenu.accountItems(agent.accountList[1], 1, agent, v, adds = true) { it }
        assertEquals(listOf(ProviderMenu.Item.MoveUp(false), ProviderMenu.Item.MoveDown(true), ProviderMenu.Item.UseFirst), second.take(3))
        assertTrue(ProviderMenu.Item.Remove in second)
        assertTrue(ProviderMenu.Item.Edit in second)
        assertTrue(ProviderMenu.Item.AddAccount in second)
        val first = ProviderMenu.accountItems(agent.accountList[0], 0, agent, v) { it }
        assertFalse(ProviderMenu.Item.UseFirst in first)
        assertEquals(ProviderMenu.Item.MoveUp(true), first.first())
        assertFalse(ProviderMenu.Item.AddAccount in first)
        // One account: no moves, no Use first.
        val one = provider("codex", "codex", "a@example.com")
        assertTrue(ProviderMenu.accountItems(one, 0, one, v) { it }.none { it == ProviderMenu.Item.UseFirst || it is ProviderMenu.Item.MoveUp })
    }

    /** The web's `showsAccounts` (web/ProviderAccounts.tsx): Codex and Antigravity signed in with a subscription show
     *  account rows, one account or several; an API key keeps the provider card; other kinds never. */
    @Test fun showsAccounts() {
        assertTrue(codex.showsAccounts)
        assertTrue(provider("codex", "codex").showsAccounts)
        assertTrue(provider("antigravity", "antigravity").showsAccounts)
        assertFalse(provider("codex", "codex").copy(status = "Ready (API key)").showsAccounts)
        assertFalse(provider("codex", "codex").copy(status = "uses an api key").showsAccounts)
        // Several accounts: rows, even when the agent's own status names a key.
        assertTrue(codex.copy(status = "API key").showsAccounts)
        assertFalse(provider("openrouter", "openrouter").showsAccounts)
        assertFalse(provider("claude", "claude").showsAccounts)
        // One sign-in: one row, the provider itself.
        assertEquals(listOf("codex"), provider("codex", "codex").accountRows.map { it.id })
        assertEquals(listOf("codex", "codex-3"), codex.accountRows.map { it.id })
    }

    /** In use: the first account in order that is ready and not at a limit; the badge of each row. */
    @Test fun inUseAndBadges() {
        val limited = provider("codex", "codex", "a@example.com").copy(limitedUntil = 2_000.0)
        val ready = provider("codex-3", "codex", "b@example.com")
        val off = provider("codex-4", "codex").copy(ready = false)
        val agent = codex.copy(accounts = listOf(limited, ready, off))
        assertEquals("codex-3", SettingsRules.inUseId(agent, 1_000.0))
        val at = { _: Double -> "03:00" }
        assertEquals(SettingsRules.RowBadge("Limited · 03:00", bad = true, strong = false), SettingsRules.accountRowBadge(limited, false, 1_000.0, at))
        assertEquals(SettingsRules.RowBadge("In use", bad = false, strong = true), SettingsRules.accountRowBadge(ready, true, 1_000.0, at))
        assertEquals("Ready", SettingsRules.accountRowBadge(ready, false, 1_000.0, at).text)
        assertEquals("Not ready", SettingsRules.accountRowBadge(off, false, 1_000.0, at).text)
        assertEquals("Not signed in", SettingsRules.accountRowBadge(off.copy(status = "Not signed in: run codex login"), false, 1_000.0, at).text)
        // After the limit: the first one is in use again.
        assertEquals("codex", SettingsRules.inUseId(agent, 3_000.0))
    }

    @Test fun decodesThePlan() {
        val p = json.decodeFromString(ProviderUsage.serializer(), """{"id":"codex","kind":"codex","name":"OpenAI Codex","ready":true,"status":"","plan":"ChatGPT Plus"}""")
        assertEquals("ChatGPT Plus", p.plan)
    }

    /** web/provideraccount.test.ts 'capHit': the same cases. */
    @Test fun capHit() {
        val now = 1_000.0
        val usage = listOf(ProviderUsage.Window("Codex", "5h", 82.0, now + 500), ProviderUsage.Window("Codex", "week", 40.0, now + 9_000))
        val a = provider("codex", "codex").copy(usage = usage)
        assertNull(SettingsRules.capHit(a, now))
        assertNull(SettingsRules.capHit(a.copy(cap = AccountUsage.Cap(fiveHour = 90)), now))
        assertEquals(SettingsRules.CapHit(now + 500), SettingsRules.capHit(a.copy(cap = AccountUsage.Cap(fiveHour = 80)), now))
        assertEquals(SettingsRules.CapHit(now + 9_000), SettingsRules.capHit(a.copy(cap = AccountUsage.Cap(fiveHour = 80, sevenDay = 40)), now))
        assertNull(SettingsRules.capHit(provider("codex", "codex").copy(usage = listOf(ProviderUsage.Window("Codex", "5h", 99.0, now - 1)), cap = AccountUsage.Cap(fiveHour = 50)), now))
        // At its cap: not in use, the next account is; its badge says until when.
        val capped = a.copy(cap = AccountUsage.Cap(fiveHour = 80))
        val agent = codex.copy(accounts = listOf(capped, provider("codex-3", "codex")))
        assertEquals("codex-3", SettingsRules.inUseId(agent, now))
        assertEquals("At its cap · 03:00", SettingsRules.accountRowBadge(capped, false, now) { "03:00" }.text)
        assertEquals(now + 500, SettingsRules.rowState(capped, false, now).usableAgain)
    }

    /** Grok Build on its plan (`subscription`) shows as an account row; with an API key (no `subscription`) it does not. */
    @Test fun planSignInShowsAccounts() {
        val p = json.decodeFromString(ProviderUsage.serializer(), """{"id":"grok","kind":"acp","agent":"grok-build","name":"Grok Build","ready":true,"status":"","subscription":true,"plan":"SuperGrok","cap":{"sevenDay":90}}""")
        assertTrue(p.showsAccounts)
        assertEquals(90, p.cap?.sevenDay)
        assertEquals("SuperGrok · Usage cap (week 90 %)", ProviderMenu.accountSub(p))
        assertFalse(p.copy(subscription = null).showsAccounts)
        // One account only: no Add account.
        val v = AccountMenu.Viewer(false, null, false)
        assertFalse(ProviderMenu.Item.AddAccount in ProviderMenu.accountItems(p, 0, p, v, adds = true) { it })
    }

    /** Usage cap for whoever manages the account; Check again only while it is limited or at its cap. */
    @Test fun capAndCheckInTheMenu() {
        val v = AccountMenu.Viewer(false, null, false)
        val a = provider("codex", "codex")
        var items = ProviderMenu.accountItems(a, 0, a, v) { it }
        assertTrue(ProviderMenu.Item.Cap("") in items)
        assertFalse(ProviderMenu.Item.CheckAgain in items)
        assertEquals("Usage cap", ProviderMenu.label(ProviderMenu.Item.Cap("")))
        val limited = a.copy(limitedUntil = System.currentTimeMillis() + 60_000.0, cap = AccountUsage.Cap(80, 90))
        items = ProviderMenu.accountItems(limited, 0, limited, v) { it }
        assertTrue(ProviderMenu.Item.CheckAgain in items)
        assertEquals("Usage cap (5 h 80 % · week 90 %)", ProviderMenu.label(ProviderMenu.Item.Cap(AccountMenu.capText(limited.cap))))
        // A shared server: not for someone else's account; the owner may.
        val shared = limited.copy(accountGrants = listOf(ProviderUsage.AccountGrant("g1", "alice", "alice", listOf("*"))))
        val bob = ProviderMenu.accountItems(shared, 0, shared, AccountMenu.Viewer(true, "bob", false)) { it }
        assertFalse(ProviderMenu.Item.CheckAgain in bob)
        assertFalse(bob.any { it is ProviderMenu.Item.Cap })
        assertTrue(ProviderMenu.Item.CheckAgain in ProviderMenu.accountItems(shared, 0, shared, AccountMenu.Viewer(true, "alice", false)) { it })
    }

    /** A task's limit row offers the other agents' usable accounts, not the one the task is on. */
    @Test fun switchOptions() {
        val agent = codex.copy(accounts = listOf(provider("codex", "codex"), provider("codex-3", "codex"),
            provider("codex-4", "codex").copy(limitedUntil = 2_000.0), provider("codex-5", "codex").copy(ready = false)))
        val list = listOf(provider("claude", "claude"), agent, provider("openrouter", "openrouter"))
        assertEquals(listOf("codex-3"), SettingsRules.switchOptions(list, "codex", 1_000.0).map { it.account.id })
        assertEquals(listOf("codex", "codex-3"), SettingsRules.switchOptions(list, null, 1_000.0).map { it.account.id })
        assertEquals("codex", SettingsRules.switchOptions(list, null, 1_000.0).first().agent.id)
    }
}
