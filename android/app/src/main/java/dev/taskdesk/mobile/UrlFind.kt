package dev.taskdesk.mobile

/**
 * Where a web address in running text ends: Android's port of web/urlfind.ts. All three apps run the cases of
 * web/urlfind.cases.json (UrlFindTest here).
 */
object UrlFind {
    /**
     * One character of an address: an ASCII sign other than a space, or any other character that is neither a space,
     * punctuation (`\p{P}`) nor an invisible format mark (`\p{Cf}`: the direction marks of mixed Arabic or Hebrew and
     * Latin text). The spaces are JavaScript's `\s` (JsSpace.CLASS), never a regex `\s`: on the JVM that is ASCII only,
     * on a phone (ICU) it also takes U+0085, which JavaScript's `\s` and so the web keep in an address. `not`: the ASCII
     * signs the finder keeps out on top, as written inside a character class (`<>\[\]`). No `(?U)`: Android's ICU
     * refuses it.
     */
    fun char(not: String = ""): String = """(?:(?![${JsSpace.CLASS}\p{Cf}$not])(?:[!-~]|\P{P}))"""

    private val AFTER_HOST = Regex("""^([a-z][\w+.-]*://[^/?#']*)'.*$""", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
    private const val ENDS = ".,;:!?'\"*`"

    /**
     * An address without the signs after it that are not part of it: the `.,;:!?` that end a sentence, a quote, the `*`
     * and backtick around it, a `)` or `]` without its opening one, and an apostrophe right after the host with all after
     * it. [md] (Markdown) also drops `_` and `~`.
     */
    fun end(url: String, md: Boolean = false): String {
        var u = AFTER_HOST.replace(url, "$1")
        val ends = if (md) ENDS + "_~" else ENDS
        while (u.isNotEmpty()) {
            val last = u.last()
            if (last in ends) { u = u.dropLast(1); continue }
            if (last == ')' || last == ']') {
                val open = if (last == ')') '(' else '['
                if (u.count { it == open } < u.count { it == last }) { u = u.dropLast(1); continue }
            }
            return u
        }
        return u
    }
}
