package dev.taskdesk.mobile

/**
 * Undo of a settings change, like the web's toast (web/undo.ts `record`): the change says what it did and how to take
 * it back; MainActivity shows it in the app's toast with Undo. The same settings as the web offers it for on the phone:
 * the voice settings (languages, dictionary, snippets), Sort by urgency and Automatic. The Undo itself is not recorded.
 */
object SettingsUndo {
    /** MainActivity: shows the toast; its Undo runs `back`. `topic` names the step for `drop`. */
    @Volatile var post: ((text: String, topic: String?, back: suspend () -> Unit) -> Unit)? = null
    /** MainActivity: takes the toast with this topic away while it shows. */
    @Volatile var take: ((topic: String) -> Unit)? = null

    fun record(text: String, topic: String? = null, back: suspend () -> Unit) { post?.invoke(text, topic, back) }

    /** A page's own Undo of the same step (Settings › Memory's "Forgot X. Undo", the web's undoTopic): the toast's Undo
     *  goes, so the step is taken back once. */
    fun drop(topic: String) { take?.invoke(topic) }
}
