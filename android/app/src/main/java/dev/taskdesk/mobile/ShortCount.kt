package dev.taskdesk.mobile

import java.text.DecimalFormatSymbols
import kotlin.math.abs

/**
 * A count, short: 950, 1.2k, 12k, 3.4M, 1.2B. The port of kit/lib/count.mjs `shortCount`, the one rule for every
 * shortened number (token counts, GitHub stars). ShortCountTest runs every case of web/count.cases.json, the same cases
 * the web and the iPhone run; change the three together.
 *
 * Under 1000 the number itself; else k, M or B with one decimal below 10 of the unit; a value that rounds to 1000 reads
 * in the next unit (999,500 is "1M"); halves round up.
 */
object ShortCount {
    private val units = listOf(1.0 to "", 1e3 to "k", 1e6 to "M", 1e9 to "B")

    /** The count short; `sep` the decimal separator (the person's language by default). */
    fun text(n: Double, sep: Char = DecimalFormatSymbols.getInstance(I18n.locale).decimalSeparator): String {
        val a = abs(n)
        var i = if (a >= 1e9) 3 else if (a >= 1e6) 2 else if (a >= 1e3) 1 else 0
        fun at(i: Int): Double {
            val u = units[i].first
            val p = if (i > 0 && a < 10 * u) 10.0 else 1.0
            return Math.round(a * p / u) / p
        }
        var v = at(i)
        while (v >= 1000 && i < units.size - 1) v = at(++i)
        val digits = if (v == Math.floor(v)) v.toLong().toString() else v.toString().replace('.', sep)
        return (if (n < 0 && v != 0.0) "-" else "") + digits + units[i].second
    }
}
