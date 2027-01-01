package dev.taskdesk.mobile

/** What counts as a mail address: the rule of kit/lib/mailaddr.mjs (the web, the server and the iPhone use the same),
 *  checked against the same cases (web/mailaddr.cases.json, MailAddressTest). */
object MailAddress {
    private val EMAIL = Regex("""^[^ @<>",;()\\\[\]\x00-\x1f\x7f-\xa0\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]+@[^ @<>",;()\\\[\]\x00-\x1f\x7f-\xa0\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]+\.[^ @<>",;()\\\[\]\x00-\x1f\x7f-\xa0\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]+$""")

    /** One plain address, at most 254 characters. */
    fun isEmail(s: String): Boolean = s.length <= 254 && EMAIL.matches(s)
}
