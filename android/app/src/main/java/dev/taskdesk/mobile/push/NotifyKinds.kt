package dev.taskdesk.mobile.push

import dev.taskdesk.mobile.tr

/** The kinds of notifications, as server/push.ts `NOTIFY_KINDS` names them (iPhone: `Push.kinds` in
 *  ios/Dreamshift/Push.swift). Each can be turned off on its own; the server gets the ones off as `off`. */
object NotifyKinds {
    data class Kind(val id: String, val title: String, val detail: String)

    /** Title and detail in the app's language (a getter: they follow a change). */
    val all get() = listOf(
        Kind("question", tr("Questions"), tr("A chat asks you something or waits for your reply")),
        Kind("approval", tr("Approvals"), tr("Fingerprint or face requests: protected accounts, your computer, logins, cards, SMS codes, passkeys")),
        Kind("done", tr("Done"), tr("A chat finished and shows its result")),
        Kind("problem", tr("Errors and limits"), tr("A chat stopped with an error or hit a usage limit")),
        Kind("reminder", tr("Back from Later"), tr("A chat in Later comes back")),
        Kind("todo", tr("To-do reminders"), tr("A reminder you set on a to-do")),
        Kind("account", tr("Logins and handovers"), tr("A login or connector broke, a Bot is handed over to you")),
    )

    /** What the server gets as `off`: known kinds only, in the server's order. */
    fun offList(off: Set<String>): List<String> = all.map { it.id }.filter { it in off }

    /** `muted` for the server: the app's own switch is off, or Android does not let the app show notifications. */
    fun muted(enabled: Boolean, osAllowed: Boolean) = !enabled || !osAllowed

    /** The Settings row's hint: off, a problem, or how many kinds come. */
    fun summary(built: Boolean, osAllowed: Boolean, enabled: Boolean, off: Set<String>): String {
        if (!built) return tr("Not in this build")
        if (!osAllowed) return tr("Off in Android settings")
        if (!enabled) return tr("Off")
        val n = offList(off).size
        val total = all.size
        return if (n == 0) tr("All") else tr("{n} of {total}", "n" to total - n, "total" to total)
    }

    /** What the test button shows, from POST /api/push/test (null: Dreamshift did not answer). */
    fun testResult(sent: Int?, configured: Boolean?): String = when {
        sent == null -> tr("Dreamshift is not reachable.")
        configured == false -> tr("Dreamshift cannot reach this phone: no Firebase key and no push relay. Its admin sets the key, or leaves TASKDESK_PUSH_RELAY on.")
        sent > 0 -> tr("Sent. It arrives in a few seconds.")
        else -> tr("Not sent: no phone registered or Firebase refused it. See the Dreamshift log.")
    }
}
