package dev.taskdesk.mobile

/**
 * The app's deep links under both names (Taskdesk is being renamed to Dreamshift; web/deeplink.cases.json, the web's
 * and the desktop app's `canonicalLink`): a `dreamshift://` link is the same link as its `taskdesk://` form, so every
 * handler (MainActivity, Pairing, NetLinks) sees `taskdesk://` only. `taskdesk://` is accepted forever. DeepLinkTest
 * runs every case; the iPhone's DeepLink.swift is the same rule. Pure.
 */
object DeepLink {
    /**
     * COMPAT-UNTIL 2027-07-05: older apps that only open taskdesk:// links
     * The scheme of the links this app makes (`NetLinks.shareLink`). It stays `taskdesk` until every app in use knows
     * `dreamshift://` (older apps only open `taskdesk://`): the one place to switch it later.
     */
    const val LINK_SCHEME = "taskdesk"

    /** The form every handler compares against. */
    private const val CANONICAL = "taskdesk://"

    /** The new name's scheme, an alias of `taskdesk://`. */
    private const val ALIAS = "dreamshift://"

    /**
     * `dreamshift://…` (the scheme in any case, after leading white space, which is kept) as `taskdesk://…`; anything
     * else as it is (a link inside other text is left to that text's own rule).
     */
    fun canonical(s: String): String {
        val lead = s.indexOfFirst { !it.isWhitespace() }.let { if (it < 0) s.length else it }
        if (!s.regionMatches(lead, ALIAS, 0, ALIAS.length, ignoreCase = true)) return s
        return s.substring(0, lead) + CANONICAL + s.substring(lead + ALIAS.length)
    }

    /** Text that holds one of the app's links under either name (a whole link typed into a field). */
    fun mentions(s: String): Boolean = s.contains(CANONICAL, ignoreCase = true) || s.contains(ALIAS, ignoreCase = true)
}
