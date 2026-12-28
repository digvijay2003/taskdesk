package dev.taskdesk.mobile

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context

/**
 * clipboard_set (server/clipboard.ts): an agent's text into this phone's clipboard. While the app is open it takes the
 * newest clip at each list poll (Store.refreshNow); a notification's Copy (DreamshiftMessaging, `open: clipboard`) opens
 * the app on its clip (MainActivity). The push names the clip's id, never its text.
 */
object ClipboardCopy {
    private val done = mutableSetOf<String>()

    /** True when it was written now (a clip is written once, unless `again`: a notification's Copy). */
    fun put(context: Context, id: String, text: String, again: Boolean = false): Boolean {
        if (text.isEmpty() || (!again && id in done)) return false
        done += id
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
        cm.setPrimaryClip(ClipData.newPlainText("Dreamshift", text))
        return true
    }
}
