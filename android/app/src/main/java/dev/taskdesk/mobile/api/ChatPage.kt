package dev.taskdesk.mobile.api

import kotlinx.serialization.Serializable

/**
 * The open chat loads its end only (like the iPhone's `ChatModel.page`): `SIZE` events, and the server brings its open
 * cards and decision stacks along (server/store.ts eventsPage). A Bot's whole chat (37k events) was 20 MB to download
 * and decode at every change while it worked; unfolded it was 100 MB. Older pages load one at a time as the person
 * scrolls up (`before`, Store.loadEarlierChat), and a changed end page joins onto them (ChatPaging); only Find in chat
 * loads the whole chat, once (Store.loadAllEarlierChat).
 */
object ChatPage {
    const val SIZE = 300
    /** A chat read for its card (the heads-up's quick answer, an approval it waits for): its last events. */
    const val TAIL = 60

    /** `from`: the id where the page's own run starts (events before it in the list are cards the server carried
     *  along); `older`: how many events are before that run. */
    @Serializable private data class Page(val events: List<ChatEvent> = emptyList(), val older: Int = 0, val from: String? = null, val version: String? = null)

    /** What a read of the chat brought: its events, how many are before them (0: the whole chat is here) and where the
     *  page's own run starts (null: the whole chat, or a server from before pages). */
    data class Decoded(val events: List<ChatEvent>, val older: Int, val from: String?, val version: String? = null)

    /** `before`: the page before that event (an older page as the person scrolls up); such pages carry no cards. */
    fun path(id: String, folded: Boolean, limit: Int?, before: String? = null, since: String? = null): String {
        val q = listOfNotNull(
            if (folded) "folded=1" else null,
            limit?.let { "limit=$it" },
            before?.let { "before=" + java.net.URLEncoder.encode(it, "UTF-8") },
            // The app reads each event's item (ItemFields): the server sends every field once (server/phoneitems.ts).
            ItemFields.SHAPE,
            since?.let { "since=" + java.net.URLEncoder.encode(it, "UTF-8") },
        )
        return "/api/tasks/$id/events" + if (q.isEmpty()) "" else "?" + q.joinToString("&")
    }

    /** The steps of one folded turn (`Api.foldEvents`), a case of web/chatwire.cases.json. */
    fun foldPath(id: String, fold: String): String =
        "/api/tasks/$id/events?fold=" + java.net.URLEncoder.encode(fold, "UTF-8").replace("+", "%20") + "&" + ItemFields.SHAPE

    /** The list without the archive (`Api.tasks`, `Api.LIST_PATH`), a case of web/chatwire.cases.json. */
    fun listPath(delta: Boolean): String = Api.LIST_PATH + if (delta) "&delta=1" else ""

    // COMPAT-UNTIL 2027-07-12: servers before chat pages (a plain list)
    /** A page (`{events, older, from}`) or the whole chat as a plain list (no `limit`, or a server from before pages). */
    fun decode(text: String): Decoded =
        if (text.firstOrNull() == '{') json.decodeFromString(Page.serializer(), text).let { Decoded(it.events.map(ItemFields::fill), it.older, it.from, it.version) }
        else Decoded(json.decodeFromString(kotlinx.serialization.builtins.ListSerializer(ChatEvent.serializer()), text).map(ItemFields::fill), 0, null)

    /** What changed since a version (`?since=`, server eventsroute.ts): `{events, removed, version}`, or `{reset}`. */
    @Serializable private data class Answer(val events: List<ChatEvent>? = null, val removed: List<String>? = null, val reset: Boolean? = null, val version: String? = null, val older: Int = 0, val from: String? = null)

    /** One answer to the open chat's poll with `since` (dev.taskdesk.mobile.ChatDelta): a delta, a reset (start again
     *  without `since`) or a page (a server that does not know `since`, or could not answer from that version). */
    sealed class Poll {
        data class Delta(val events: List<ChatEvent>, val removed: List<String>, val version: String?) : Poll()
        data class Reset(val version: String?) : Poll()
        data class Page(val page: Decoded) : Poll()
    }

    fun decodePoll(text: String): Poll {
        if (text.firstOrNull() != '{') return Poll.Page(decode(text))
        // One decode for every form (a page is ~1 MB for a Bot).
        val a = json.decodeFromString(Answer.serializer(), text)
        if (a.reset == true) return Poll.Reset(a.version)
        if (a.removed != null) return Poll.Delta(a.events.orEmpty().map(ItemFields::fill), a.removed, a.version)
        return Poll.Page(Decoded(a.events.orEmpty().map(ItemFields::fill), a.older, a.from, a.version))
    }
}
