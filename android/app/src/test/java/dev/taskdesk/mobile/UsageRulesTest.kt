package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.UsageSummary
import dev.taskdesk.mobile.api.json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The phone's AI cost page reads GET /api/usage and says the same as web/Usage.tsx (and the iPhone's UsageReportTests). */
class UsageRulesTest {
    private val s = json.decodeFromString(UsageSummary.serializer(), """
        {"from":0,"to":1,"days":7,"scope":"all","total":{"cost":200,"paid":50,"perUse":10,"subscriptions":40,"calls":1234,"tokens":9},
         "fees":[{"id":"a1","vendor":"claude","label":"Alice","plan":null,"planName":null,"source":null,"monthly":null,"inPeriod":0},
                 {"id":"openai:bob","vendor":"openai","label":"Bob · Codex","plan":"plus","planName":"Plus","source":"api","monthly":20,"inPeriod":4.6}],
         "feesEditable":true,
         "plans":{"claude":{"list":[],"fetched":null,"error":null,"source":"claude.com/pricing"},"openai":{"list":[],"fetched":1,"error":null,"source":"openai.com"},"google":{"list":[],"fetched":null,"error":"no page","source":"one.google.com"}},
         "providers":[{"kind":"claude","label":"Claude","paidAs":"subscription","cost":40,"perUse":0,"subscriptions":40,"share":0.8,"calls":900,"value":180},
                      {"kind":"openrouter","label":"OpenRouter","paidAs":"perUse","cost":10,"perUse":10,"subscriptions":0,"share":0.2,"calls":30,"value":10},
                      {"kind":"ollama","label":"Ollama","paidAs":"local","cost":0,"perUse":0,"subscriptions":0,"share":0,"calls":4,"value":0}],
         "perDay":[{"day":"2026-12-01","cost":25,"byProvider":{"claude":20,"openrouter":5}},{"day":"2026-12-02","cost":25,"byProvider":{"claude":20,"openrouter":5}}],
         "perPerson":[{"id":"alice","label":"Alice","cost":30,"share":0.6},{"id":"bob","label":"Bob","cost":20,"share":0.4}],
         "perTask":[{"id":"t1","label":"Build","cost":20,"share":0.4},{"id":"t2","label":"Fix","cost":10,"share":0.2},{"id":"t3","label":"Docs","cost":8,"share":0.16},
                    {"id":"t4","label":"Ops","cost":6,"share":0.12},{"id":"t5","label":"Test","cost":4,"share":0.08},{"id":"t6","label":"Plan","cost":2,"share":0.04},{"id":"t7","label":"Idle","cost":0,"share":0}],
         "otherAgents":[],
         "people":[],"kinds":[],"categories":[],"models":[],"top":[]}
    """)

    @Test fun moneyLikeTheWeb() {
        assertEquals("$1,234", UsageRules.money(1234.4))
        assertEquals("$42", UsageRules.money(42.0))
        assertEquals("$4.50", UsageRules.money(4.5))
        assertEquals("26 %", UsageRules.pct(0.256))
    }

    @Test fun decodesTheServerSummary() {
        assertEquals(50.0, s.total.paid, 0.0)
        assertEquals(listOf("claude", "openrouter", "ollama"), s.providers.map { it.kind })
        assertEquals(5.0, s.perDay.first().byProvider["openrouter"]!!, 0.0)
    }

    /** A server from before the split sends none of the new fields: the page still decodes and shows the total. */
    @Test fun olderServerWithoutTheSplitStillDecodes() {
        val old = json.decodeFromString(UsageSummary.serializer(), """{"days":30,"total":{"cost":12,"paid":3,"calls":10}}""")
        assertTrue(old.providers.isEmpty())
        assertTrue(UsageRules.tasks(old, false).isEmpty())
        assertTrue(UsageRules.people(old).isEmpty())
    }

    @Test fun providerBadgeAndCost() {
        val p = s.providers
        assertEquals("Subscription", UsageRules.paidAs(p[0]))
        assertEquals("Pay per use", UsageRules.paidAs(p[1]))
        assertEquals("Local", UsageRules.paidAs(p[2]))
        assertEquals("Free", UsageRules.cost(p[2]))
        assertEquals("$10", UsageRules.cost(p[1]))
    }

    @Test fun tasksShowFiveThenAllThatCost() {
        assertEquals(listOf("t1", "t2", "t3", "t4", "t5"), UsageRules.tasks(s, false).map { it.id })
        assertEquals("a task that cost nothing is left out", 6, UsageRules.tasks(s, true).size)
    }

    @Test fun peopleOnlyForAnAdminWithSeveral() {
        assertEquals(2, UsageRules.people(s).size)
        assertTrue(UsageRules.people(s.copy(scope = "mine")).isEmpty())
    }

    @Test fun dayTextNamesTheSplit() = assertEquals("12-01: $25 · Claude $20 · OpenRouter $5", UsageRules.dayText(s.perDay[0], s))

    /** Pick plan: only the Claude accounts whose plan Anthropic does not say, and only for those who may set plans. */
    @Test fun pickPlanOnlyWhereEditable() {
        assertEquals(listOf("a1"), UsageRules.editable(s).map { it.id })
        assertTrue(UsageRules.editable(s.copy(feesEditable = false)).isEmpty())
    }

    @Test fun monthSteps() {
        assertEquals("2025-12", UsageRules.shiftMonth("2026-01", -1))
        assertEquals("2027-01", UsageRules.shiftMonth("2026-12", 1))
    }

    @Test fun notesNameUnknownPlansOnlyWhenThere() {
        assertTrue(UsageRules.planUnknown(s, "claude"))
        assertFalse(UsageRules.planUnknown(s, "codex"))
        val notes = UsageRules.planNotes(s).joinToString(" ")
        assertTrue(notes.contains("Pick it for each, so the page knows what you pay"))
        assertFalse("a vendor no row uses is not named", notes.contains("one.google.com"))
        val known = s.copy(fees = s.fees.map { it.copy(plan = it.plan ?: "max_5x") })
        assertTrue("all well: no note at all", UsageRules.planNotes(known).isEmpty())
    }

    /** #1582: a price list older than 3 days comes back with `stale: true` and no error; its old prices still count, so
     *  the phone says from when they are, as the web does. */
    @Test fun stalePriceListIsNamedWithItsDate() {
        val at = 1_796_000_000_000.0
        val stale = s.copy(
            plans = s.plans + ("openai" to s.plans.getValue("openai").copy(stale = true, fetched = at)),
            fees = s.fees.map { it.copy(plan = it.plan ?: "pro") },
        )
        assertEquals(listOf("Prices from ${UsageRules.dateText(at)}, the pricing page could not be read (openai.com). OpenAI subscriptions count at the last known prices."), UsageRules.planNotes(stale))
    }

    @Test fun staleListOfAVendorNoRowUsesIsNotNamed() {
        val other = s.copy(plans = s.plans + ("google" to UsageSummary.PlanList(source = "one.google.com", fetched = 1.0, stale = true)))
        assertFalse(UsageRules.planNotes(other).joinToString().contains("one.google.com"))
    }
}
