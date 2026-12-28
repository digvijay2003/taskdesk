package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent

/**
 * Undo of a chat just made, like the web's Z (web/undo.ts undoNewChat): a new chat, a fork, a hired Bot, a to-do handed
 * to an agent, the agent that frees up the computer and the chat that connects a connector say so in the toast, with
 * Undo. Undo deletes the chat only while it has no work in it yet (`wentOn`, the web's chatWentOn, on the service's
 * copy of the chat); else it keeps it and says so. Store.newChatMade shows the toast; screens outside the Store reach it
 * through `made` (MainActivity sets `post`). Every case of web/undo.cases.json runs in NewChatUndoTest and the iPhone's
 * NewChatUndoTests. Change them together.
 */
object NewChatUndo {
    /** A forked chat's first line (shared/items/noteitem.ts FORKED_FROM): the server sets it as the line's labelKey. */
    const val FORKED_FROM = "Forked from “{title}” before “{text}”." // i18n-ignore: a key the server sets, not text
    private val WORK = setOf("assistant", "fold", "ask", "done", "stack")

    /** Whether the chat already has an answer, a card, a fold or a second message, so deleting it would lose work.
     *  In a fork only what comes after its last "Forked from" line counts: any message sent there is new work. */
    fun wentOn(chat: List<ChatEvent>): Boolean {
        val fork = chat.indexOfLast { it.hidden == null && it.kind == "status" && it.labelKey == FORKED_FROM }
        val maxUsers = if (fork >= 0) 0 else 1
        var users = 0
        for (e in chat.drop(fork + 1)) {
            if (e.hidden != null) continue
            if (e.kind in WORK) return true
            if (e.kind == "user" && ++users > maxUsers) return true
        }
        return false
    }

    /** A short quote of a title for the toast (web/undo.ts quote): “Fix the login page”; never half an emoji. */
    fun quote(s: String?, max: Int = 40): String {
        val t = (s ?: "").replace(Regex("\\s+"), " ").trim()
        if (t.isEmpty()) return "it" // i18n-ignore: as the web's quote
        return if (t.length <= max) "“$t”" else "“${clip(t, max - 1)}…”"
    }

    /** The first `max` chars, never half an emoji: the web's clip (web/imagerefs.ts), the `clip` cases of
     *  web/undo.cases.json. */
    fun clip(s: String, max: Int): String {
        if (s.length <= max) return s
        return s.take(if (max > 0 && s[max - 1].isHighSurrogate()) max - 1 else max)
    }

    /** MainActivity: Store.newChatMade. */
    @Volatile var post: ((what: String, id: String) -> Unit)? = null

    /** A screen made a chat (a hired Bot, a connector's agent chat): the toast with Undo. */
    fun made(what: String, id: String) { post?.invoke(what, id) }
}
