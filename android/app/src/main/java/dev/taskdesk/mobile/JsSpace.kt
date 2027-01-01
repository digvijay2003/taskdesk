package dev.taskdesk.mobile

/**
 * JavaScript's `\s`, the one space rule of the Android app (the web's regexes use `\s`; their cases run here too:
 * the "spaces" and trigger cases of web/textin.cases.json, TextInTest).
 *
 * Spelled out because neither of Android's own ways works: the JVM's `\s` is ASCII only, and Android's regex is ICU,
 * which refuses the `(?U)` flag and `Pattern.UNICODE_CHARACTER_CLASS` (a `PatternSyntaxException` on a real phone,
 * while the JVM unit tests stay green). NoUnicodeFlagTest keeps both out of the app's sources.
 */
object JsSpace {
    /** For inside a regex character class: `Regex("[${JsSpace.CLASS}]+")`. No `\s` in it: on the JVM that is ASCII
     *  only, on a phone (ICU) Unicode White_Space, which also takes U+0085. */
    const val CLASS = """\t\n\u000B\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF"""

    /** The same list for one code point. */
    fun isSpace(cp: Int): Boolean =
        cp == 0x20 || cp in 0x09..0x0D || cp == 0xA0 || cp == 0x1680 || cp in 0x2000..0x200A ||
            cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF
}
