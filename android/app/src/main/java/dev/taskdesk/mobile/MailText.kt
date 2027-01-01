package dev.taskdesk.mobile

import dev.taskdesk.mobile.gen.MailEntities

/**
 * Mail text as a person reads it, the web's `readable` (web/inbox-rules.ts, kit/lib/mailtext.mjs): character references
 * decoded (every HTML name, from MailEntities: the same table, written by scripts/gen-contracts.ts), invisible filler
 * (mail preheaders) gone, no runs of blank lines or layout indentation. The Inbox shows messages, summaries and list rows
 * through it. MailTextTest runs every case of web/mailtext.cases.json, the same cases the web and the iPhone run.
 * Hand-written scanning, no regex: Android's ICU `\d`, `\s` and case-insensitive classes are wider than the web's.
 */
object MailText {
    fun readable(t: String): String = tidyText(decodeEntities(t))

    /**
     * One line of a message for a list row: the web's `previewText` without Slack's emoji names, cut to `max` UTF-16 units
     * as the web cuts it, never through an emoji (a high surrogate left at the end goes).
     */
    fun preview(t: String, max: Int = 200): String {
        val out = StringBuilder()
        var gap = false
        for (c in readable(t)) {
            if (isSpace(c)) { gap = true; continue }
            if (gap) { out.append(' '); gap = false }
            out.append(c)
        }
        if (out.length > max) out.setLength(if (max > 0 && Character.isHighSurrogate(out[max - 1])) max - 1 else max)
        return out.toString()
    }

    /**
     * Character references (named, decimal, hex) to their characters. An unknown name stays as it is, so does a code
     * point that is no character (0, a surrogate, past U+10FFFF). Names are case-sensitive; only an all-caps name
     * (&AMP;) reads as its lowercase one.
     */
    fun decodeEntities(t: String): String {
        if ('&' !in t) return t
        val out = StringBuilder(t.length)
        var i = 0
        while (i < t.length) {
            val ref = if (t[i] == '&') reference(t, i) else null
            if (ref != null) {
                out.append(ref.second)
                i = ref.first
            } else {
                out.append(t[i])
                i++
            }
        }
        return out.toString()
    }

    /**
     * No invisible filler, one space for a run of spaces, tabs and no-break spaces, each line trimmed, at most one blank
     * line in a row. A ZWNJ/ZWJ between two real characters is text (emoji sequences, Persian words).
     */
    fun tidyText(t: String): String {
        fun real(i: Int) = i >= 0 && i < t.length && !isSpace(t[i]) && !isFiller(t[i])
        val lines = mutableListOf(StringBuilder())
        var run = false
        for ((i, c) in t.withIndex()) {
            if (isFiller(c) && !((c == '\u200c' || c == '\u200d') && real(i - 1) && real(i + 1))) continue
            if (c == '\u00a0' || c == '\t' || c == ' ') {
                if (!run) lines.last().append(' ')
                run = true
                continue
            }
            run = false
            if (c == '\n') {
                val line = lines.last()
                if (line.isNotEmpty() && line.last() == '\r') line.setLength(line.length - 1)
                lines.add(StringBuilder())
            } else {
                lines.last().append(c)
            }
        }
        val out = StringBuilder()
        var blanks = 0
        for ((n, line) in lines.withIndex()) {
            val l = trimmed(line)
            if (n > 0) {
                blanks = if (l.isEmpty()) blanks + 1 else 0
                if (blanks < 2) out.append('\n')
            }
            out.append(l)
        }
        return trimmed(out)
    }

    /** The reference that starts at `i` (an "&"): where it ends and its text, or null when it is none or stays as written. */
    private fun reference(s: String, i: Int): Pair<Int, String>? {
        var k = i + 1
        if (k < s.length && s[k] == '#') {
            k++
            val hex = k < s.length && (s[k] == 'x' || s[k] == 'X')
            if (hex) k++
            val start = k
            var n = 0
            while (k < s.length) {
                val d = digit(s[k], hex) ?: break
                n = minOf(n * (if (hex) 16 else 10) + d, 0x110000)
                k++
            }
            if (k == start || k >= s.length || s[k] != ';' || n <= 0 || n > 0x10ffff || n in 0xd800..0xdfff) return null
            return k + 1 to String(Character.toChars(n))
        }
        val start = k
        while (k < s.length && isLetter(s[k])) k++
        if (k == start) return null
        while (k < s.length && s[k] in '0'..'9') k++
        if (k >= s.length || s[k] != ';') return null
        val name = s.substring(start, k)
        val text = MailEntities.named[name] ?: if (name == asciiUpper(name)) MailEntities.named[asciiLower(name)] else null
        return text?.let { k + 1 to it }
    }

    private fun digit(c: Char, hex: Boolean): Int? = when (c) {
        in '0'..'9' -> c - '0'
        in 'a'..'f' -> if (hex) c - 'a' + 10 else null
        in 'A'..'F' -> if (hex) c - 'A' + 10 else null
        else -> null
    }

    private fun isLetter(c: Char) = c in 'A'..'Z' || c in 'a'..'z'
    private fun asciiUpper(s: String) = String(CharArray(s.length) { s[it].let { c -> if (c in 'a'..'z') c - 32 else c } })
    private fun asciiLower(s: String) = String(CharArray(s.length) { s[it].let { c -> if (c in 'A'..'Z') c + 32 else c } })

    /** Invisible characters mail layouts pad with: zero-width ones, the soft hyphen, the BOM, word joiners, … */
    private fun isFiller(c: Char) =
        c in '\u200b'..'\u200f' || c == '\u00ad' || c == '\ufeff' || c == '\u034f' || c in '\u2060'..'\u2064' || c == '\u180e'

    /** The web's whitespace (JavaScript's \s and trim): spaces, line ends and Unicode's space separators. */
    private fun isSpace(c: Char) = when (c) {
        in '\u0009'..'\u000d', ' ', '\u00a0', '\u1680', in '\u2000'..'\u200a', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff' -> true
        else -> false
    }

    private fun trimmed(s: CharSequence): String {
        var a = 0
        var b = s.length
        while (a < b && isSpace(s[a])) a++
        while (b > a && isSpace(s[b - 1])) b--
        return s.substring(a, b)
    }
}
