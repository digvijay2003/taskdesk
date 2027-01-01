package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ApiException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive

/**
 * Texts of the toast's Undo steps, as the web's (web/undo.ts quote, shared/text/clip.ts clip): every toast that names a
 * chat, a vault or a to-do quotes it the same way. The `clip` cases of web/undo.cases.json run in NewChatUndoTest.
 */
object UndoText {
    /** A short quote of a title for the toast (web/undo.ts quote): “Fix the login page”; never half an emoji. */
    fun quote(s: String?, max: Int = 40): String {
        val t = (s ?: "").replace(Regex("\\s+"), " ").trim()
        if (t.isEmpty()) return "it" // i18n-ignore: as the web's quote
        return if (t.length <= max) "“$t”" else "“${clip(t, max - 1)}…”"
    }

    /** The first `max` chars, never half an emoji: the web's clip (shared/text/clip.ts), the `clip` cases of
     *  web/undo.cases.json. */
    fun clip(s: String, max: Int): String {
        if (s.length <= max) return s
        return s.take(if (max > 0 && s[max - 1].isHighSurrogate()) max - 1 else max)
    }

    /** The toast of an Undo that did not go through (web/undo.ts, the iPhone's Store.undoable). */
    fun cant(what: String, why: String): String = tr("Can't undo: {what}. {why}", "what" to what, "why" to why)

    /** Why an Undo did not go through, in the same words on every toast: its coroutine was cancelled while the toast's
     *  scope still runs ("Cancelled.", never the coroutine's own message), the server no longer has the thing (`gone`,
     *  for a 404), else the error's own text. */
    fun why(e: Throwable, gone: String? = null): String = when {
        e is CancellationException -> tr("Cancelled.")
        e is ApiException && e.code == 404 && gone != null -> gone
        else -> e.message?.takeIf { it.isNotBlank() } ?: tr("Did not work")
    }

    /** Runs an Undo's `back`: null when it went through, else the toast's text. No server: "Not connected.". A cancel
     *  of the calling scope itself goes on up (the screen went away; nobody would see the toast). */
    suspend fun attempt(what: String, connected: Boolean, gone: String? = null, back: suspend () -> Unit): String? {
        if (!connected) return cant(what, tr("Not connected."))
        return try {
            back()
            null
        } catch (e: Exception) {
            if (e is CancellationException && !currentCoroutineContext().isActive) throw e
            cant(what, why(e, gone))
        }
    }
}
