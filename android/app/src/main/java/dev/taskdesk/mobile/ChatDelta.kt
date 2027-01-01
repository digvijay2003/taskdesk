package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent

/**
 * What changed in the open chat since its version (`?since=<version>`, server store.ts eventsSince): the poll asks only
 * for that instead of the whole page at every change (a Bot's page was ~0.2 MB gzipped, ~1.2 MB to decode, each time
 * the agent wrote a line). The same rules as the web's `applyDelta` and `foldChanged` (web/chatload.ts) and the
 * iPhone's ChatDelta: changed events in their place, new ones at the end, hidden ones out (a fold row with its first
 * step). Pure; ChatDeltaTest runs every case of web/chatdelta.cases.json, as the web and the iPhone do (change them
 * together).
 */
object ChatDelta {
    /** A polled page can grow by deltas only so far: once they added more rows than this, the chat loads its page again
     *  (a Bot that works for hours would otherwise keep every row it wrote, and each change works them all out). */
    const val MAX_GROWTH = dev.taskdesk.mobile.api.ChatPage.SIZE

    /** `list` with the delta applied; null when it changes a step inside a turn the server folded (its events do not
     *  say which are new): the chat loads its page again. `start`: where a chat loaded only in part starts (a change of
     *  an older event it does not have stays out). */
    fun apply(list: List<ChatEvent>, events: List<ChatEvent>, removed: List<String>, start: Double?): List<ChatEvent>? {
        if (foldChanged(list, events)) return null
        if (events.isEmpty() && removed.isEmpty()) return list
        val gone = removed.toHashSet()
        val byId = HashMap<String, ChatEvent>(events.size * 2)
        for (e in events) byId[e.id] = e
        val out = ArrayList<ChatEvent>(list.size + events.size)
        for (e in list) {
            if (e.id in gone || (e.kind == "fold" && (e.from ?: "") in gone)) continue
            out.add(byId.remove(e.id) ?: e)
        }
        for (e in events) if (e.id in byId && !(start != null && e.at < start)) out.add(e)
        return out
    }

    /** Whether the delta changes a step inside a turn the server folded: an event the chat does not have whose time lies
     *  within a fold row's `start`…`end`. A new event comes after every fold. */
    fun foldChanged(list: List<ChatEvent>, events: List<ChatEvent>): Boolean {
        val folds = list.mapNotNull { e -> if (e.kind == "fold" && e.start != null && e.end != null) e.start to e.end else null }
        if (folds.isEmpty()) return false
        val end = folds.maxOf { it.second }
        val ids = list.mapTo(HashSet(list.size)) { it.id }
        return events.any { e -> e.at <= end && e.id !in ids && folds.any { (s, t) -> s <= e.at && e.at <= t } }
    }

    /** Where a chat loaded only in part starts: the time of `from` (the first row of its own run), null when unknown. */
    fun start(list: List<ChatEvent>, from: String?): Double? = from?.let { f -> list.firstOrNull { it.id == f }?.at }
}
