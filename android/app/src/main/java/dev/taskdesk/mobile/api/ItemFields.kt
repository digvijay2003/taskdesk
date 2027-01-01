package dev.taskdesk.mobile.api

import dev.taskdesk.mobile.gen.ActivityItem
import dev.taskdesk.mobile.gen.AssistantMessageItem
import dev.taskdesk.mobile.gen.ChatItem
import dev.taskdesk.mobile.gen.CommandItem
import dev.taskdesk.mobile.gen.CompactionItem
import dev.taskdesk.mobile.gen.ErrorItem
import dev.taskdesk.mobile.gen.FileChangeItem
import dev.taskdesk.mobile.gen.NoticeItem
import dev.taskdesk.mobile.gen.Part
import dev.taskdesk.mobile.gen.RequestItem
import dev.taskdesk.mobile.gen.StepArg
import dev.taskdesk.mobile.gen.Tone
import dev.taskdesk.mobile.gen.UserMessageItem
import dev.taskdesk.mobile.gen.base
import dev.taskdesk.mobile.gen.stepOutput

/**
 * The chat rows come from the item (shared/contracts/chatitem.schema.json): the app asks for the events page with
 * `item=2` (ChatPage.path), and the server sends each event once, as its item plus what the item does not carry
 * (server/phoneitems.ts). The screens read the event's fields, so every event is filled from its item when it is
 * decoded: each field the event leaves out is taken from the item. An older server sends the event's own fields (and
 * maybe no item), which then stay as they are. The same rule as the iPhone's ItemFields.swift; both run every case of
 * shared/items/itemonly.cases.json. `ChatItem.base` (the fields every item has) and `stepOutput` (a tool step's output)
 * are generated with the items (scripts/gen-contracts.ts, gen/ChatItem.kt).
 */
object ItemFields {
    /** The query flag of an app that reads the item (server/phoneitems.ts): `item=2`, every field once; builds before it
     *  sent `item=1`, which keeps a few small values on the event too. A server from before `item=2` answers the older
     *  shape, which the app reads as well. */
    const val SHAPE = "item=2"

    private fun some(s: String?): String? = s?.takeIf { it.isNotEmpty() }
    private fun notePart(p: Part): NotePart = NotePart(p.key, p.vars, p.subs?.mapValues { notePart(it.value) })
    private fun toneName(t: Tone): String? = when (t) {
        Tone.INFO -> "info"
        Tone.RETRY -> "retry"
        Tone.WARN -> "warn"
        Tone.DANGER -> "danger"
        Tone.UNKNOWN -> null
    }
    private fun argRow(a: StepArg): ArgRow = ArgRow(a.k, a.v, a.d?.toInt(), a.label?.let { l -> RowLabel(l.key, l.vars, l.sub?.let { LabelPart(it.key, it.vars) }) })

    /**
     * The event with every field it leaves out read from its item (server/phoneitems.ts `SAME`: which field of which
     * kind). A tool step takes its label, icon, argument lines, command and output from the item only when it has no
     * label of its own (the older shape always has one).
     */
    fun fill(e: ChatEvent): ChatEvent {
        val item = e.item ?: return e
        return when {
            e.kind == "user" && item is UserMessageItem -> e.copy(text = e.text ?: some(item.text))
            // An agent text's `phase` and a compaction's `before`/`after`/`trigger` stay in the item (this app reads
            // the compaction's sizes from `sizeKey`/`sizeVars`).
            e.kind == "assistant" && item is AssistantMessageItem -> e.copy(text = e.text ?: some(item.text))
            e.kind == "status" && item is NoticeItem -> e.copy(text = e.text ?: some(item.text), icon = e.icon ?: some(item.icon), tone = e.tone ?: toneName(item.tone))
            e.kind == "orchestrator" && item is NoticeItem -> e.copy(text = e.text ?: some(item.text), reason = e.reason ?: some(item.detail))
            e.kind == "error" && item is ErrorItem -> e.copy(text = e.text ?: some(item.text))
            e.kind == "activity" && item is ActivityItem -> e.copy(
                text = e.text ?: some(item.text),
                labelKey = e.labelKey ?: some(item.labelKey),
                labelVars = e.labelVars ?: item.vars,
                labelSubs = e.labelSubs ?: item.subs?.mapValues { notePart(it.value) },
                icon = e.icon ?: some(item.icon),
                act = e.act ?: some(item.act),
                ref = e.ref ?: item.ref?.let { Ref(it.id, it.title) },
                who = e.who ?: some(item.who),
                whoKey = e.whoKey ?: some(item.whoKey),
                whoVars = e.whoVars ?: item.whoVars,
                url = e.url ?: some(item.url),
                title = e.title ?: some(item.title),
                where = e.where ?: some(item.where),
            )
            e.kind == "compact" && item is CompactionItem -> e.copy(
                summary = e.summary ?: some(item.summary),
                labelKey = e.labelKey ?: some(item.labelKey),
                icon = e.icon ?: some(item.icon),
                sizeKey = e.sizeKey ?: some(item.sizeKey),
                sizeVars = e.sizeVars ?: item.sizeVars,
            )
            e.kind == "command" && item is CommandItem -> e.copy(
                command = e.command ?: some(item.command),
                output = e.output ?: some(item.output),
                exitCode = e.exitCode ?: item.exitCode?.toInt(),
                approvedBy = e.approvedBy ?: some(item.person),
            )
            e.kind == "ask" && item is RequestItem -> e.copy(question = e.question ?: some(item.title), closed = e.closed ?: some(item.closedReason))
            e.kind == "done" && item is RequestItem -> e.copy(summary = e.summary ?: some(item.title), closed = e.closed ?: some(item.closedReason))
            e.kind == "stack" && item is RequestItem -> e.copy(title = e.title ?: some(item.title), closed = e.closed ?: some(item.closedReason))
            e.kind == "tool" && e.label == null && e.labelKey == null -> {
                val b = item.base ?: return e
                val file = item as? FileChangeItem
                // Exactly as the older fields had it (an empty text or list too).
                e.copy(
                    label = b.label,
                    labelKey = b.labelKey,
                    labelVars = e.labelVars ?: b.vars,
                    labelSub = e.labelSub ?: b.subs?.get("sub")?.let { LabelPart(it.key, it.vars) },
                    icon = e.icon ?: b.icon,
                    act = e.act ?: b.act,
                    source = e.source ?: b.source?.let { ToolSource(it.name) },
                    kv = e.kv ?: b.args?.map(::argRow),
                    cmd = e.cmd ?: b.cmd ?: (item as? CommandItem)?.command?.let(::some),
                    result = e.result ?: item.stepOutput,
                    added = e.added ?: file?.added?.toInt(),
                    removed = e.removed ?: file?.removed?.toInt(),
                )
            }
            else -> e
        }
    }
}
