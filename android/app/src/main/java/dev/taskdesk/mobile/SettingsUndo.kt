package dev.taskdesk.mobile

/**
 * Undo of a settings change, like the web's toast (web/undo.ts `record`): the change says what it did and how to take
 * it back; MainActivity shows it in the app's toast with Undo. The same settings as the web offers it for on the phone:
 * the voice settings (languages, dictionary, snippets), Sort by urgency and Automatic. The Undo itself is not recorded.
 */
object SettingsUndo {
    /** MainActivity: shows the toast; its Undo runs `back`. */
    @Volatile var post: ((text: String, back: suspend () -> Unit) -> Unit)? = null

    fun record(text: String, back: suspend () -> Unit) { post?.invoke(text, back) }
}
