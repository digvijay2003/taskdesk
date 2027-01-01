import Foundation

/// The chat rows come from the item (shared/contracts/chatitem.schema.json): the app asks for the events page with
/// `item=2` (API.eventsPath), and the server sends each event once, as its item plus what the item does not carry
/// (server/phoneitems.ts). The views read the event's fields, so every event is filled from its item when it is
/// decoded: each field the event leaves out is taken from the item. An older server sends the event's own fields
/// (and maybe no item), which then stay as they are. The same rule as Android's ItemFields.kt, both run every case of
/// shared/items/itemonly.cases.json. `ChatItem.base` (the fields every item has) and `stepOutput` (a tool step's output)
/// are generated with the items (scripts/gen-contracts.ts, Gen/ChatItem.swift).
extension ChatEvent {
    /// The event with every field it leaves out read from its item (server/phoneitems.ts `SAME`: which field of which
    /// kind). A tool step takes its label, icon, argument lines, command and output from the item only when it has no
    /// label of its own (the older shape always has one).
    func filledFromItem() -> ChatEvent {
        guard let item else { return self }
        var e = self
        func some(_ s: String?) -> String? { (s ?? "").isEmpty ? nil : s }
        switch (kind, item) {
        case ("user", .userMessage(let x)): e.text = e.text ?? some(x.text)
        // An agent text's `phase` stays in the item (this app does not read it).
        case ("assistant", .assistantMessage(let x)): e.text = e.text ?? some(x.text)
        case ("status", .notice(let x)):
            e.text = e.text ?? some(x.text)
            e.icon = e.icon ?? some(x.icon)
            e.tone = e.tone ?? some(x.tone.rawValue)
        case ("orchestrator", .notice(let x)):
            e.text = e.text ?? some(x.text)
            e.reason = e.reason ?? some(x.detail)
        case ("error", .error(let x)): e.text = e.text ?? some(x.text)
        case ("activity", .activity(let x)):
            e.text = e.text ?? some(x.text)
            e.labelKey = e.labelKey ?? some(x.labelKey)
            e.labelVars = e.labelVars ?? x.vars
            e.labelSubs = e.labelSubs ?? x.subs?.mapValues(Self.notePart)
            e.icon = e.icon ?? some(x.icon)
            e.act = e.act ?? some(x.act)
            e.ref = e.ref ?? x.ref.map { TaskRef(id: $0.id, title: $0.title) }
            e.who = e.who ?? some(x.who)
            e.whoKey = e.whoKey ?? some(x.whoKey)
            e.whoVars = e.whoVars ?? x.whoVars
            e.url = e.url ?? some(x.url)
            e.title = e.title ?? some(x.title)
            e.`where` = e.`where` ?? some(x.`where`)
        case ("compact", .compaction(let x)):
            e.summary = e.summary ?? some(x.summary)
            e.labelKey = e.labelKey ?? some(x.labelKey)
            e.icon = e.icon ?? some(x.icon)
            e.sizeKey = e.sizeKey ?? some(x.sizeKey)
            e.sizeVars = e.sizeVars ?? x.sizeVars
            e.trigger = e.trigger ?? some(x.trigger.rawValue)
            e.before = e.before ?? x.before
            e.after = e.after ?? x.after
        case ("command", .command(let x)):
            e.command = e.command ?? some(x.command)
            e.output = e.output ?? some(x.output)
            e.exitCode = e.exitCode ?? x.exitCode
            e.approvedBy = e.approvedBy ?? some(x.person)
        case ("ask", .request(let x)):
            e.question = e.question ?? some(x.title)
            e.closed = e.closed ?? some(x.closedReason)
        case ("done", .request(let x)):
            e.summary = e.summary ?? some(x.title)
            e.closed = e.closed ?? some(x.closedReason)
        case ("stack", .request(let x)):
            e.title = e.title ?? some(x.title)
            e.closed = e.closed ?? some(x.closedReason)
        case ("tool", _):
            guard e.label == nil, e.labelKey == nil, let b = item.base else { break }
            // Exactly as the older fields had it (an empty text or list too).
            e.label = b.label
            e.labelKey = b.labelKey
            e.labelVars = e.labelVars ?? b.vars
            e.labelSub = e.labelSub ?? b.subs?["sub"].map { LabelPart(key: $0.key, vars: $0.vars) }
            e.icon = e.icon ?? b.icon
            e.act = e.act ?? b.act
            e.source = e.source ?? b.source.map { ToolSource(name: $0.name) }
            e.kv = e.kv ?? b.args?.map(Self.argRow)
            if case .command(let c) = item { e.cmd = e.cmd ?? b.cmd ?? some(c.command) } else { e.cmd = e.cmd ?? b.cmd }
            e.result = e.result ?? item.stepOutput
            if case .fileChange(let f) = item {
                e.added = e.added ?? f.added
                e.removed = e.removed ?? f.removed
            }
        default: break
        }
        return e
    }

    private static func notePart(_ p: ChatItem.Part) -> NotePart {
        NotePart(key: p.key, vars: p.vars, subs: p.subs?.mapValues(notePart))
    }

    private static func argRow(_ a: ChatItem.StepArg) -> ArgRow {
        ArgRow(k: a.k, v: a.v, d: a.d, label: a.label.map { ArgRow.RowLabel(key: $0.key, vars: $0.vars, sub: $0.sub.map { LabelPart(key: $0.key, vars: $0.vars) }) })
    }
}
