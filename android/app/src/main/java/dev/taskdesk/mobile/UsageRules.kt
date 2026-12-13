package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.UsageSummary
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** The Usage page's words and numbers, the same rules as web/Usage.tsx (and the iPhone's UsageReport.swift). */
object UsageRules {
    val VENDOR_NAME = mapOf("claude" to "Anthropic", "openai" to "OpenAI", "google" to "Google")

    fun money(x: Double): String = when {
        x >= 100 -> "$" + String.format(Locale.US, "%,d", x.roundToLong())
        x >= 10 -> "$" + x.roundToLong()
        else -> "$" + String.format(Locale.US, "%.2f", x)
    }
    fun pct(x: Double): String = "${(x * 100).roundToInt()} %"
    fun kTok(x: Double): String = "${(x / 1000).roundToInt()}k"
    fun ago(t: Double, now: Double = System.currentTimeMillis().toDouble()): String {
        val h = (now - t) / 3_600_000
        return if (h < 1) tr("less than an hour ago") else if (h < 48) tr("{h} h ago", "h" to h.roundToInt()) else tr("{n} days ago", "n" to (h / 24).roundToInt())
    }

    /** A day in the app's language, like the web's `toLocaleDateString(uiLocale())`. */
    fun dateText(ms: Double, zone: ZoneId = ZoneId.systemDefault()): String =
        DateTimeFormatter.ofLocalizedDate(FormatStyle.SHORT).withLocale(I18n.locale).format(Instant.ofEpochMilli(ms.toLong()).atZone(zone))

    /** The oldest out-of-date price list a subscription counts with (web `staleDate`), else null. */
    fun staleDate(s: UsageSummary): Double? =
        s.fees.mapNotNull { f -> s.plans[f.vendor ?: "claude"]?.takeIf { it.stale }?.fetched }.minOrNull()

    /** The note under "actually paid": plan prices that can't be read or are out of date, or plans nobody knows. */
    fun paidNote(s: UsageSummary): String {
        val stale = staleDate(s)
        return when {
            s.fees.any { s.plans[it.vendor ?: "claude"]?.error != null } -> tr("actually paid · plan prices unavailable")
            stale != null -> tr("actually paid · plan prices from {date}", "date" to dateText(stale))
            s.fees.any { it.plan == null } -> tr("actually paid · some plans unknown")
            else -> tr("actually paid")
        }
    }

    /** The Subscriptions group's note: price sources that can't be read or are out of date, Claude plans nobody knows, else the total. */
    fun subscriptionNotes(s: UsageSummary): String {
        val used = s.fees.map { it.vendor ?: "claude" }.distinct()
        val broken = used.filter { s.plans[it]?.error != null }
        val unknown = s.fees.any { (it.vendor ?: "claude") == "claude" && it.plan == null && s.plans["claude"]?.error == null }
        val notes = broken.map { v ->
            tr("Plan prices can't be read from {source} right now ({error}). {vendor} subscriptions don't count until an update fixes it.", "source" to (s.plans[v]?.source ?: v), "error" to s.plans[v]?.error, "vendor" to (VENDOR_NAME[v] ?: v))
        }.toMutableList()
        for (v in used) {
            val p = s.plans[v]?.takeIf { it.stale } ?: continue
            val at = p.fetched ?: continue
            notes += tr("Prices from {date}, the pricing page could not be read ({source}). {vendor} subscriptions count at the last known prices.", "date" to dateText(at), "source" to p.source, "vendor" to (VENDOR_NAME[v] ?: v))
        }
        if (unknown) notes += if (s.feesEditable) tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. Pick it in Settings › Usage on the web.")
        else tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. An admin can pick it on the web.")
        if (broken.isEmpty() && !unknown) notes += tr("{amount} a month in total.", "amount" to money(s.fees.sumOf { it.monthly ?: 0.0 }))
        notes += tr("List prices: discounts and vouchers are not included.")
        return notes.joinToString(" ")
    }

    /** The cost split (the four add up to the total), in the order a reader expects. */
    fun costParts(s: UsageSummary): List<UsageSummary.Share> {
        val p = s.stats.parts ?: return emptyList()
        val t = s.total.cost
        return listOf(
            Triple("cacheRead", tr("Reading the prompt cache"), p.cacheRead),
            Triple("cacheWrite", tr("Writing the prompt cache"), p.cacheWrite),
            Triple("output", tr("The answers"), p.output),
            Triple("input", tr("New input"), p.input),
        ).map { (id, label, cost) -> UsageSummary.Share(id, label, cost, if (t > 0) cost / t else 0.0, 0.0) }
    }

    /** The context sizes that had calls, as bars. */
    fun contextRows(s: UsageSummary): List<UsageSummary.Share> = s.stats.contexts.filter { it.calls > 0 }.map { c ->
        UsageSummary.Share(c.label, tr("{label} · {cost}/call", "label" to c.label, "cost" to money(c.perCall)), c.cost, if (s.total.cost > 0) c.cost / s.total.cost else 0.0, c.calls)
    }

    /** The web's person colors (web/team.ts `personColor`, without a color the person picked), as 0xRRGGBB. */
    fun personColor(id: String): Long {
        val palette = longArrayOf(0x6366f1, 0x0ea5e9, 0x10b981, 0xf59e0b, 0xec4899, 0x8b5cf6, 0x14b8a6, 0xef4444)
        var h = 0L
        for (ch in id) h = (h * 31 + ch.code) and 0xffffffffL
        return palette[(h % palette.size).toInt()]
    }
}
