package dev.taskdesk.mobile

import android.content.Context
import dev.taskdesk.mobile.api.json
import kotlinx.serialization.Serializable

/**
 * The reply box's text and its quote, saved per task on this phone, so they stay when you leave the task or the app
 * (also after the app was closed), like the iPhone's Drafts and QuoteDrafts. Kept in the app's own preferences (never
 * backed up, data_extraction_rules.xml); unpairing forgets them.
 */
object Drafts {
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("drafts", 0)

    fun get(ctx: Context, taskId: String): String = prefs(ctx).getString("draft.$taskId", null).orEmpty()

    fun set(ctx: Context, taskId: String, text: String) {
        val e = prefs(ctx).edit()
        if (text.isEmpty()) e.remove("draft.$taskId") else e.putString("draft.$taskId", text)
        e.apply()
    }

    /** Text that was not sent goes back into the saved draft, in front of what is there (the task's screen may be closed). */
    fun restore(ctx: Context, taskId: String, text: String) = set(ctx, taskId, merge(text, get(ctx, taskId)))

    /** `back` in front of `now`, once: nothing changes when it is blank or already in the box as a paragraph of its own
     *  (`holds`). Pure, tested. */
    fun merge(back: String, now: String): String {
        if (holds(now, back)) return now
        return if (now.isEmpty()) back else back + "\n\n" + now
    }

    /** Whether the box already holds `text` as a paragraph of its own: how a message comes back into it (`text`, a blank
     *  line, what was typed since). Never a match inside other text: "ok" is not in "look at the logs", so a message
     *  taken back or not sent is never dropped. The same rule as web/draftmerge.ts `holdsParagraph`, with the same cases
     *  (web/draftmerge.cases.json). */
    fun holds(box: String, text: String): Boolean {
        val t = text.trim()
        val b = box.trim()
        if (t.isEmpty()) return true
        return b == t || b.startsWith("$t\n\n") || b.endsWith("\n\n$t") || b.contains("\n\n$t\n\n")
    }

    /** The quote above the reply box: whose message, its excerpt and the message's id (to scroll to it). */
    @Serializable data class SavedQuote(val who: String, val excerpt: String, val eventId: String = "") {
        val quote: Quote get() = Quote(who, excerpt)
    }

    fun quote(ctx: Context, taskId: String): SavedQuote? =
        prefs(ctx).getString("quote.$taskId", null)?.let { runCatching { json.decodeFromString(SavedQuote.serializer(), it) }.getOrNull() }

    fun setQuote(ctx: Context, taskId: String, q: SavedQuote?) {
        val e = prefs(ctx).edit()
        if (q == null) e.remove("quote.$taskId") else e.putString("quote.$taskId", json.encodeToString(SavedQuote.serializer(), q))
        e.apply()
    }

    /** The pages' draft of a card with several questions: the shown page and each page's state. */
    @Serializable data class PagesDraft(val at: Int, val states: List<MultiAsk.PageState>)
    @Serializable private data class SavedPages(val t: Long, val v: PagesDraft)
    @Serializable private data class SavedFields(val t: Long, val v: List<String>)
    @Serializable private data class Stamp(val t: Long = 0)

    /**
     * What the person typed or picked on an open card (the pages of a card with several questions, a card's form),
     * kept per card like the reply box's draft: leaving the task or closing the app never loses it. Only an open card
     * reads it back, so an answered card's draft does nothing; drafts older than 30 days go (web/carddraft.ts).
     */
    fun cardPages(ctx: Context, cardId: String): PagesDraft? =
        prefs(ctx).getString("card.$cardId.pages", null)?.let { runCatching { json.decodeFromString(SavedPages.serializer(), it).v }.getOrNull() }

    fun setCardPages(ctx: Context, cardId: String, d: PagesDraft?) =
        saveCard(ctx, "card.$cardId.pages", d?.let { json.encodeToString(SavedPages.serializer(), SavedPages(System.currentTimeMillis(), it)) })

    fun cardFields(ctx: Context, cardId: String): List<String>? =
        prefs(ctx).getString("card.$cardId.fields", null)?.let { runCatching { json.decodeFromString(SavedFields.serializer(), it).v }.getOrNull() }

    fun setCardFields(ctx: Context, cardId: String, v: List<String>?) =
        saveCard(ctx, "card.$cardId.fields", v?.let { json.encodeToString(SavedFields.serializer(), SavedFields(System.currentTimeMillis(), it)) })

    private const val KEEP_MS = 30L * 24 * 3600 * 1000

    private fun saveCard(ctx: Context, key: String, value: String?) {
        val p = prefs(ctx)
        val e = p.edit()
        if (value == null) e.remove(key) else e.putString(key, value)
        val now = System.currentTimeMillis()
        p.all.forEach { (k, v) ->
            if (!k.startsWith("card.") || k == key) return@forEach
            val t = (v as? String)?.let { runCatching { json.decodeFromString(Stamp.serializer(), it).t }.getOrNull() } ?: 0
            if (now - t > KEEP_MS) e.remove(k)
        }
        e.apply()
    }

    /** Unpairing: every draft goes. */
    fun clear(ctx: Context) { prefs(ctx).edit().clear().apply() }
}
