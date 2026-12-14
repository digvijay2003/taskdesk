package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.UsageSummary
import java.time.Instant
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** The AI cost page's words and numbers, the same rules as web/Usage.tsx (and the iPhone's UsageReport.swift). */
object UsageRules {
    val VENDOR_NAME = mapOf("claude" to "Anthropic", "openai" to "OpenAI", "google" to "Google")
    /** How many tasks show before "Show more". */
    const val TASKS_FIRST = 5

    fun money(x: Double): String = when {
        x >= 1000 -> "$" + String.format(Locale.US, "%,d", x.roundToLong())
        x == Math.rint(x) -> "$" + x.roundToLong()
        else -> "$" + String.format(Locale.US, "%.2f", x)
    }
    fun pct(x: Double): String = "${(x * 100).roundToInt()} %"

    /** A day in the app's language, like the web's `toLocaleDateString(uiLocale())`. */
    fun dateText(ms: Double, zone: ZoneId = ZoneId.systemDefault()): String =
        DateTimeFormatter.ofLocalizedDate(FormatStyle.SHORT).withLocale(I18n.locale).format(Instant.ofEpochMilli(ms.toLong()).atZone(zone))

    /** The badge of a provider row. */
    fun paidAs(p: UsageSummary.Provider): String = when (p.paidAs) {
        "perUse" -> tr("Pay per use")
        "mixed" -> tr("Plan + per use")
        "local" -> tr("Local")
        else -> tr("Subscription")
    }

    /** A provider's cost: Free for a local model. */
    fun cost(p: UsageSummary.Provider): String = if (p.paidAs == "local") tr("Free") else money(p.cost)

    /** The Claude row needs a plan nobody knows yet (picked on the web). */
    fun planUnknown(s: UsageSummary, kind: String): Boolean =
        kind == "claude" && s.fees.any { (it.vendor ?: "claude") == "claude" && it.plan == null } && s.plans["claude"]?.error == null

    /** What may be wrong with the plan prices (web `planNotes`): a vendor's page that can't be read, an old price list,
     *  Claude accounts without a known plan. Empty when all is well: then the page shows no note. */
    fun planNotes(s: UsageSummary): List<String> {
        val used = s.fees.map { it.vendor ?: "claude" }.distinct()
        val notes = used.filter { s.plans[it]?.error != null }.map { v ->
            tr("Plan prices can't be read from {source} right now ({error}). {vendor} subscriptions don't count until an update fixes it.", "source" to (s.plans[v]?.source ?: v), "error" to s.plans[v]?.error, "vendor" to (VENDOR_NAME[v] ?: v))
        }.toMutableList()
        for (v in used) {
            val p = s.plans[v]?.takeIf { it.stale } ?: continue
            val at = p.fetched ?: continue
            notes += tr("Prices from {date}, the pricing page could not be read ({source}). {vendor} subscriptions count at the last known prices.", "date" to dateText(at), "source" to p.source, "vendor" to (VENDOR_NAME[v] ?: v))
        }
        if (planUnknown(s, "claude")) notes += if (s.feesEditable) tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. Pick it for each, so the page knows what you pay.")
        else tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. An admin can pick it here.")
        return notes
    }

    /** The Claude accounts whose plan the person may pick here (web Usage.tsx `editable`): only where they may set plans
     *  and the price list reads, and not those whose plan Anthropic says. */
    fun editable(s: UsageSummary): List<UsageSummary.Fee> =
        if (!s.feesEditable || s.plans["claude"]?.error != null) emptyList() else s.fees.filter { (it.vendor ?: "claude") == "claude" && it.source != "api" }

    /** The tasks the page lists: those that cost something, the first five unless all are shown. */
    fun tasks(s: UsageSummary, all: Boolean): List<UsageSummary.Share> {
        val list = s.perTask.filter { it.cost > 0 }
        return if (all) list else list.take(TASKS_FIRST)
    }

    /** Per person only for an admin with several people (as on the web). */
    fun people(s: UsageSummary): List<UsageSummary.Share> = if (s.scope == "all" && s.perPerson.size > 1) s.perPerson else emptyList()

    /** The day's split, read out by TalkBack (the web's hover tip): "12-10: $3.69 · Claude $3.18 · …". */
    fun dayText(d: UsageSummary.Day, s: UsageSummary): String =
        (listOf(d.day.takeLast(5) + ": " + money(d.cost)) + s.providers.filter { (d.byProvider[it.kind] ?: 0.0) > 0 }.map { "${it.label} ${money(d.byProvider.getValue(it.kind))}" }).joinToString(" · ")

    /** `YYYY-MM` of now (UTC, like the ledger's days) and the month `by` steps away. */
    fun monthOf(now: Instant = Instant.now()): String = YearMonth.from(now.atZone(ZoneOffset.UTC)).toString()
    fun shiftMonth(m: String, by: Int): String = YearMonth.parse(m).plusMonths(by.toLong()).toString()
    /** The month's name in the app's language ("December 2026"). */
    fun monthName(m: String): String = YearMonth.parse(m).format(DateTimeFormatter.ofPattern("LLLL yyyy", I18n.locale))
}
