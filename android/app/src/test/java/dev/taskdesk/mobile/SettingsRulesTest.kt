package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.AccountUsage
import dev.taskdesk.mobile.api.ProviderUsage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Settings' rules say what the iPhone's SettingsView, NotificationsView, BehaviorView and UsageView say. */
class SettingsRulesTest {

    @Test fun behaviorSummary() {
        assertEquals("Default", SettingsRules.behaviorSummary(false, false, false, false))
        assertEquals("Next chat · Voice off · Links in app", SettingsRules.behaviorSummary(true, false, true, true))
        assertEquals("Next chat · Chat full width", SettingsRules.behaviorSummary(true, false, false, false, chatFullWidth = true))
    }

    @Test fun onlyWebLinksOpenInTheApp() {
        assertTrue(SettingsRules.isWeb("https://example.com"))
        assertTrue(SettingsRules.isWeb("HTTP://example.com"))
        assertFalse(SettingsRules.isWeb("mailto:a@example.com"))
        assertFalse(SettingsRules.isWeb("taskdesk://pair"))
    }

    @Test fun liveLocale() {
        assertEquals("de-DE", SettingsRules.liveLocale("auto", "de"))
        assertEquals("fr-FR", SettingsRules.liveLocale("auto", "fr"))
        assertEquals("es-ES", SettingsRules.liveLocale("auto", "es"))
        assertEquals("en-US", SettingsRules.liveLocale("auto", "it"))
        assertEquals("en-US", SettingsRules.liveLocale("en-US", "de"))
        assertEquals("hallo welt wie", SettingsRules.liveJoin(listOf("hallo", " welt "), "wie"))
        assertEquals("hallo", SettingsRules.liveJoin(listOf("hallo"), ""))
    }

    @Test fun accounts() {
        val now = 1_000_000.0
        val a = AccountUsage(id = "a", email = "a@example.com", rank = 2, active = true)
        val b = AccountUsage(id = "b", email = "b@example.com", rank = 1, limitedUntil = now + 1000)
        val c = AccountUsage(id = "c", email = "c@example.com", mayUse = false)
        val d = AccountUsage(id = "d", email = "d@example.com", expired = true)
        assertEquals(listOf("b", "a", "d"), SettingsRules.shownAccounts(listOf(a, b, c, d)).map { it.id })
        val at = { _: Double -> "03:00" }
        assertEquals(SettingsRules.RowBadge("In use", bad = false, strong = true), SettingsRules.accountBadge(a, now, at))
        assertEquals(SettingsRules.RowBadge("Limited · 03:00", bad = true, strong = false), SettingsRules.accountBadge(b, now, at))
        assertEquals("Sign-in expired", SettingsRules.accountBadge(d, now, at)?.text)
        assertEquals("Token rejected", SettingsRules.accountBadge(d.copy(expired = null, state = "rejected"), now, at)?.text)
        assertEquals("At its cap", SettingsRules.accountBadge(a.copy(state = "capped", capped = AccountUsage.Capped("fiveHour", null)), now, at)?.text)
        assertEquals("At its cap · 03:00", SettingsRules.accountBadge(a.copy(state = "capped", capped = AccountUsage.Capped("fiveHour", now + 5)), now, at)?.text)
        assertEquals(now + 5, SettingsRules.rowState(a.copy(state = "capped", capped = AccountUsage.Capped("fiveHour", now + 5)), now).usableAgain)
        assertEquals("Ready", SettingsRules.accountBadge(AccountUsage(id = "e", email = "e@example.com", state = "ok"), now, at)?.text)
        assertNull(SettingsRules.accountBadge(c.copy(state = "ok"), now, at))
        assertEquals("Claude rejected its token. Sign it in again on your computer.", SettingsRules.accountProblem(d, now))
        assertEquals(SettingsRules.RowBadge("Skipped", bad = true, strong = false), SettingsRules.accountBadge(a.copy(state = "problem", problem = "x"), now, at))
        assertEquals("x", SettingsRules.accountProblem(a.copy(state = "problem", problem = "x"), now))
        assertEquals("No chat running", SettingsRules.tasksRunning(0))
        assertEquals("1 chat running", SettingsRules.tasksRunning(1))
        assertEquals("3 chats running", SettingsRules.tasksRunning(3))
        assertEquals("not checked yet", SettingsRules.checkedAgo(null, now))
        assertEquals("checked 5 min ago", SettingsRules.checkedAgo(now - 5 * 60_000, now))
    }

    @Test fun providersByVendorAndLimits() {
        val now = 1_000_000.0
        val agy = ProviderUsage(id = "agy", kind = "antigravity", name = "Antigravity", ready = true, usage = listOf(
            ProviderUsage.Window("Gemini", "5h", 100.0, now + 5000), ProviderUsage.Window("Claude", "week", 40.0, null),
        ))
        val list = listOf(ProviderUsage(id = "claude", kind = "claude"), agy, ProviderUsage(id = "or", kind = "openrouter"), ProviderUsage(id = "cx", kind = "codex"))
        assertEquals(listOf("Google", "OpenAI", "Open source"), SettingsRules.byVendor(list).map { it.label })
        // vendorOrder (web/vendors.ts): Claude first, ready or not; then ready sections, then the rest; inside each part
        // Claude, OpenAI, Google and Grok first, the others by name.
        val order = SettingsRules.vendorOrder(listOf("Claude" to false, "OpenAI" to true, "Google" to true, "Open source" to false), { it.first }, { it.second })
        assertEquals(listOf("Claude", "OpenAI", "Google", "Open source"), order.map { it.first })
        val ready = AccountUsage(email = "a@example.com")
        // Only Antigravity is ready here: Google comes before OpenAI.
        assertEquals(listOf("Claude", "Google", "OpenAI", "Open source"), SettingsRules.usageSections(listOf(ready), list, now).map { it.label })
        assertEquals(listOf("Google", "OpenAI", "Open source"), SettingsRules.usageSections(emptyList(), list, now).map { it.label })
        val g = SettingsRules.groups(agy, now)
        assertEquals(listOf("Gemini", "Claude"), g.map { it.name })
        assertTrue(g[0].limited)
        assertEquals("5 hours", g[0].windows[0].label)
        assertNull(SettingsRules.limit(agy, now))
        val all = agy.copy(usage = listOf(ProviderUsage.Window("Gemini", "5h", 100.0, now + 5000)))
        assertEquals(now + 5000, SettingsRules.limit(all, now)?.resetsAt)
        val codexSpark = ProviderUsage(id = "cx", kind = "codex", name = "Codex", ready = true, usage = listOf(
            ProviderUsage.Window("Codex", "week", 100.0, now + 5000),
            ProviderUsage.Window("GPT-5.3 Spark", "week", 0.0, now + 5000, oneModel = true),
        ))
        assertEquals(now + 5000, SettingsRules.limit(codexSpark, now)?.resetsAt)
        assertEquals(now + 9, SettingsRules.limit(agy.copy(limitedUntil = now + 9), now)?.resetsAt)
    }
}
