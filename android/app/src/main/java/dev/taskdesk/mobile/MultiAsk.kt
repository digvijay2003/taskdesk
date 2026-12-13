package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.AskPage
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.Option

/** A card with several questions (ask_user `more`), the rules of web/multiask.ts: one page per question, radio buttons
 *  or tick boxes, "Other" with a text field, Skip; all answers go to the agent as one message in the web's format.
 *  Tested with every case of web/multiask.cases.json (MultiAskTest), the cases iOS MultiAskTests runs too. */
object MultiAsk {
    /** One page's state: the picked option indices, the Other text (`other` non-null: Other is picked) and Skip. */
    data class PageState(val picked: List<Int> = emptyList(), val other: String? = null, val skipped: Boolean = false)

    /** The pages of a card: its own question first (reminders are not answers), then the `more` questions. */
    fun pages(question: String, options: List<Option>, multi: Boolean?, more: List<AskPage>?): List<AskPage> =
        listOf(AskPage(question, options.filter { !it.isRemind }, multi)) + more.orEmpty().map { it.copy(options = it.options.filter { o -> !o.isRemind }) }

    fun pages(e: ChatEvent): List<AskPage> = pages(e.question.orEmpty(), e.options.orEmpty(), e.multi, e.more)

    /** A card that shows as pages: it has `more` questions and options of its own (web Dock.tsx `paged`). */
    fun paged(e: ChatEvent): Boolean = !e.more.isNullOrEmpty() && e.options.orEmpty().any { !it.isRemind } && e.proposal == null

    /** Picks option `i` (or Other, i = -1): a single-choice page keeps only it, a multi page toggles it. */
    fun pick(page: AskPage, s: PageState, i: Int): PageState {
        if (page.multi != true) return if (i < 0) PageState(other = s.other ?: "") else PageState(picked = listOf(i))
        if (i < 0) return s.copy(other = if (s.other == null) "" else null, skipped = false)
        return s.copy(picked = if (i in s.picked) s.picked - i else (s.picked + i).sorted(), skipped = false)
    }

    /** A page counts as answered when it has a pick, a written Other, or was skipped. */
    fun answered(s: PageState): Boolean = s.skipped || s.picked.isNotEmpty() || !s.other.isNullOrBlank()

    /** What one page says: the picks' replies (or labels), the Other text, or "(skipped)". */
    fun answer(page: AskPage, s: PageState): String {
        if (s.skipped || !answered(s)) return "(skipped)"
        val parts = s.picked.mapNotNull { page.options.getOrNull(it) }.map { it.replyText.trim() }.toMutableList()
        s.other?.trim()?.takeIf { it.isNotEmpty() }?.let { parts += it }
        return parts.joinToString("; ")
    }

    private fun strip(q: String) = q.replace(Regex("\\s+"), " ").trim()

    /** The one message to the agent: each question with its answer. */
    fun text(pages: List<AskPage>, states: List<PageState>): String =
        pages.mapIndexed { i, p -> "${i + 1}. ${strip(p.question)}\n→ ${answer(p, states.getOrNull(i) ?: PageState())}" }.joinToString("\n\n")

    /** The message Submit sends for this card (`text`): it repeats the questions, so it holds a "?" but answers the
     *  card; never a side question (web/multiask.ts `isPagedAnswer`). */
    fun isPagedAnswer(e: ChatEvent, text: String): Boolean =
        !e.more.isNullOrEmpty() && text.trim().startsWith("1. ${strip(e.question.orEmpty())}\n→ ")
}
