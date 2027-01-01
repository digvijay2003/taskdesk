package dev.taskdesk.mobile

/**
 * A Linear (or similar) issue key at the start or end of a task title ("LIN-39: rebase …", "Fix login (LIN-12)"): the
 * task list shows the title without it. Same rules as web/issuekey.ts and the iPhone's IssueKey.swift; IssueKeyTest runs
 * every case of web/issuekey.cases.json.
 */
object IssueKey {
    private const val KEY = "[A-Z][A-Z0-9]{1,6}-[0-9]{1,6}"
    // JavaScript's `\s` is JsSpace (a no-break space too, as on the web and the iPhone); `\z` is the end of the title
    // only, as JavaScript's `$` (Java's `$` also matches before a last line break).
    private val LEAD = Regex("^[${JsSpace.CLASS}]*(?:\\[($KEY)\\][${JsSpace.CLASS}]*[:–—-]?|($KEY)[${JsSpace.CLASS}]*[:–—-]?)[${JsSpace.CLASS}]+(?=[^${JsSpace.CLASS}])")
    private val TRAIL = Regex("[${JsSpace.CLASS}]*(?:\\(($KEY)\\)|\\[($KEY)\\])[${JsSpace.CLASS}]*\\z")

    data class Split(val title: String, val key: String? = null)

    fun split(title: String): Split {
        LEAD.find(title)?.let { m -> return Split(title.substring(m.range.last + 1), m.groupValues[1].ifEmpty { m.groupValues[2] }) }
        TRAIL.find(title)?.let { m -> if (m.range.first > 0) return Split(title.substring(0, m.range.first), m.groupValues[1].ifEmpty { m.groupValues[2] }) }
        return Split(title)
    }
}
