import Foundation

/// ChatEvent's card box and its decode and encode (API.swift has its fields).
///
/// `ChatModel.compute` runs on a worker of the cooperative pool, whose stack is 512 KB, and copies events through deep
/// helpers; in the Debug build every copy takes its own slot, so every byte of ChatEvent counts in every row. The fields
/// only cards use (about 270 bytes inline) live in one box out of line, nil for a row without a card; the event holds a
/// pointer to it. ChatStackTests holds the size. A new card-only field goes into `CardFields` (with a computed
/// accessor in API.swift); .claude/rules/chat-items.md.
extension ChatEvent {
    /// The fields only cards use: a passkey OK (`approval`), a person's question on a card (`cardQ`), a merge, split or
    /// takeover card (`proposal`) and a card's tickbox (`tick`).
    struct CardFields: Equatable {
        var approval: ApprovalInfo?
        var cardQ: CardQRef?
        var proposal: Proposal?
        var tick: Tick?
    }

    /// `CardFields` on the heap: one pointer in the event. `indirect`, so it is a value: a change makes a new box (a
    /// copy of the event never sees it) and two events compare by the fields, not by the box.
    indirect enum CardBox: Equatable {
        case fields(CardFields)
        var fields: CardFields { switch self { case .fields(let f): return f } }
    }

    /// The card's fields (all nil for a row without a card). Setting them keeps no box when all are nil, so an event
    /// without card fields compares equal whatever happened to it.
    var cardFields: CardFields {
        get { card?.fields ?? CardFields() }
        set { card = newValue == CardFields() ? nil : .fields(newValue) }
    }

    /// The keys on the wire, one per field (the card's fields and the fold times too). The decode and the encode below
    /// switch over them, so the compiler holds both to every key; ChatEventCodingTests holds every field to a key.
    enum CodingKeys: String, CodingKey, CaseIterable {
        case id, at, kind, text, by, mode, name, summary, isError, question, context, options, links, commands, offer
        case shellBlocks, fields, browser, approval, media, qa, cardQ, answered, byOrchestrator, closed, nextSteps
        case oneOf, todos, chosen, watch, chosenMany, action, reason, label, command, exitCode, askId, index, `where`
        case person, queued, uuid, sendingNow, explain, asks, handover, proposal, tick, act, ref, who, whoKey, whoVars
        case url, before, after, trigger, args, result, labelKey, labelVars, labelSub, icon, source, labelSubs, tone
        case sizeKey, sizeVars, output, approvedBy, kv, cmd, running, added, removed, sub, quiet, foldId, ms, start
        case end, stopped, count, from, to, files, title, cards, voice, reactions, input, multi, more, deciding
        case turnedBack, item
    }

    /// As the synthesized decode read it: a required `id`, `at` and `kind`; every other field when present (a value
    /// of the wrong type fails the event, `action` reads lossy); a fold row's times leniently, only on a fold row.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func v<T: Decodable>(_ k: CodingKeys) throws -> T? { try c.decodeIfPresent(T.self, forKey: k) }
        id = try c.decode(String.self, forKey: .id)
        at = try c.decode(Double.self, forKey: .at)
        kind = try c.decode(String.self, forKey: .kind)
        var box = CardFields()
        for k in c.allKeys {
            switch k {
            case .id, .at, .kind: break
            case .text: text = try v(k)
            case .by: by = try v(k)
            case .mode: mode = try v(k)
            case .name: name = try v(k)
            case .summary: summary = try v(k)
            case .isError: isError = try v(k)
            case .question: question = try v(k)
            case .context: context = try v(k)
            case .options: options = try v(k)
            case .links: links = try v(k)
            case .commands: commands = try v(k)
            case .offer: offer = try v(k)
            case .shellBlocks: shellBlocks = try v(k)
            case .fields: fields = try v(k)
            case .browser: browser = try v(k)
            case .approval: box.approval = try v(k)
            case .media: media = try v(k)
            case .qa: qa = try v(k)
            case .cardQ: box.cardQ = try v(k)
            case .answered: answered = try v(k)
            case .byOrchestrator: byOrchestrator = try v(k)
            case .closed: closed = try v(k)
            case .nextSteps: nextSteps = try v(k)
            case .oneOf: oneOf = try v(k)
            case .todos: todos = try v(k)
            case .chosen: chosen = try v(k)
            case .watch: watch = try v(k)
            case .chosenMany: chosenMany = try v(k)
            case .action: action = try c.decode(LossyString.self, forKey: k).wrappedValue
            case .reason: reason = try v(k)
            case .label: label = try v(k)
            case .command: command = try v(k)
            case .exitCode: exitCode = try v(k)
            case .askId: askId = try v(k)
            case .index: index = try v(k)
            case .`where`: `where` = try v(k)
            case .person: person = try v(k)
            case .queued: queued = try v(k)
            case .uuid: uuid = try v(k)
            case .sendingNow: sendingNow = try v(k)
            case .explain: explain = try v(k)
            case .asks: asks = try v(k)
            case .handover: handover = try v(k)
            case .proposal: box.proposal = try v(k)
            case .tick: box.tick = try v(k)
            case .act: act = try v(k)
            case .ref: ref = try v(k)
            case .who: who = try v(k)
            case .whoKey: whoKey = try v(k)
            case .whoVars: whoVars = try v(k)
            case .url: url = try v(k)
            case .before: before = try v(k)
            case .after: after = try v(k)
            case .trigger: trigger = try v(k)
            case .args: args = try v(k)
            case .result: result = try v(k)
            case .labelKey: labelKey = try v(k)
            case .labelVars: labelVars = try v(k)
            case .labelSub: labelSub = try v(k)
            case .icon: icon = try v(k)
            case .source: source = try v(k)
            case .labelSubs: labelSubs = try v(k)
            case .tone: tone = try v(k)
            case .sizeKey: sizeKey = try v(k)
            case .sizeVars: sizeVars = try v(k)
            case .output: output = try v(k)
            case .approvedBy: approvedBy = try v(k)
            case .kv: kv = try v(k)
            case .cmd: cmd = try v(k)
            case .running: running = try v(k)
            case .added: added = try v(k)
            case .removed: removed = try v(k)
            case .sub: sub = try v(k)
            case .quiet: quiet = try v(k)
            case .foldId: foldId = try v(k)
            case .ms: ms = try v(k)
            case .start: start = try? c.decodeIfPresent(Double.self, forKey: k)
            case .end: end = try? c.decodeIfPresent(Double.self, forKey: k)
            case .stopped: stopped = try v(k)
            case .count: count = try v(k)
            case .from: from = try v(k)
            case .to: to = try v(k)
            case .files: files = try v(k)
            case .title: title = try v(k)
            case .cards: cards = try v(k)
            case .voice: voice = try v(k)
            case .reactions: reactions = try v(k)
            case .input: input = try v(k)
            case .multi: multi = try v(k)
            case .more: more = try v(k)
            case .deciding: deciding = try v(k)
            case .turnedBack: turnedBack = try v(k)
            case .item: item = try v(k)
            }
        }
        cardFields = box
        if kind != "fold" { start = nil; end = nil }
    }

    /// As the synthesized encode wrote it (ChatCache keeps the chat so): every field that is set, `action` always.
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        for k in CodingKeys.allCases {
            switch k {
            case .id: try c.encode(id, forKey: k)
            case .at: try c.encode(at, forKey: k)
            case .kind: try c.encode(kind, forKey: k)
            case .text: try c.encodeIfPresent(text, forKey: k)
            case .by: try c.encodeIfPresent(by, forKey: k)
            case .mode: try c.encodeIfPresent(mode, forKey: k)
            case .name: try c.encodeIfPresent(name, forKey: k)
            case .summary: try c.encodeIfPresent(summary, forKey: k)
            case .isError: try c.encodeIfPresent(isError, forKey: k)
            case .question: try c.encodeIfPresent(question, forKey: k)
            case .context: try c.encodeIfPresent(context, forKey: k)
            case .options: try c.encodeIfPresent(options, forKey: k)
            case .links: try c.encodeIfPresent(links, forKey: k)
            case .commands: try c.encodeIfPresent(commands, forKey: k)
            case .offer: try c.encodeIfPresent(offer, forKey: k)
            case .shellBlocks: try c.encodeIfPresent(shellBlocks, forKey: k)
            case .fields: try c.encodeIfPresent(fields, forKey: k)
            case .browser: try c.encodeIfPresent(browser, forKey: k)
            case .approval: try c.encodeIfPresent(approval, forKey: k)
            case .media: try c.encodeIfPresent(media, forKey: k)
            case .qa: try c.encodeIfPresent(qa, forKey: k)
            case .cardQ: try c.encodeIfPresent(cardQ, forKey: k)
            case .answered: try c.encodeIfPresent(answered, forKey: k)
            case .byOrchestrator: try c.encodeIfPresent(byOrchestrator, forKey: k)
            case .closed: try c.encodeIfPresent(closed, forKey: k)
            case .nextSteps: try c.encodeIfPresent(nextSteps, forKey: k)
            case .oneOf: try c.encodeIfPresent(oneOf, forKey: k)
            case .todos: try c.encodeIfPresent(todos, forKey: k)
            case .chosen: try c.encodeIfPresent(chosen, forKey: k)
            case .watch: try c.encodeIfPresent(watch, forKey: k)
            case .chosenMany: try c.encodeIfPresent(chosenMany, forKey: k)
            case .action: try c.encode(LossyString(wrappedValue: action), forKey: k)
            case .reason: try c.encodeIfPresent(reason, forKey: k)
            case .label: try c.encodeIfPresent(label, forKey: k)
            case .command: try c.encodeIfPresent(command, forKey: k)
            case .exitCode: try c.encodeIfPresent(exitCode, forKey: k)
            case .askId: try c.encodeIfPresent(askId, forKey: k)
            case .index: try c.encodeIfPresent(index, forKey: k)
            case .`where`: try c.encodeIfPresent(`where`, forKey: k)
            case .person: try c.encodeIfPresent(person, forKey: k)
            case .queued: try c.encodeIfPresent(queued, forKey: k)
            case .uuid: try c.encodeIfPresent(uuid, forKey: k)
            case .sendingNow: try c.encodeIfPresent(sendingNow, forKey: k)
            case .explain: try c.encodeIfPresent(explain, forKey: k)
            case .asks: try c.encodeIfPresent(asks, forKey: k)
            case .handover: try c.encodeIfPresent(handover, forKey: k)
            case .proposal: try c.encodeIfPresent(proposal, forKey: k)
            case .tick: try c.encodeIfPresent(tick, forKey: k)
            case .act: try c.encodeIfPresent(act, forKey: k)
            case .ref: try c.encodeIfPresent(ref, forKey: k)
            case .who: try c.encodeIfPresent(who, forKey: k)
            case .whoKey: try c.encodeIfPresent(whoKey, forKey: k)
            case .whoVars: try c.encodeIfPresent(whoVars, forKey: k)
            case .url: try c.encodeIfPresent(url, forKey: k)
            case .before: try c.encodeIfPresent(before, forKey: k)
            case .after: try c.encodeIfPresent(after, forKey: k)
            case .trigger: try c.encodeIfPresent(trigger, forKey: k)
            case .args: try c.encodeIfPresent(args, forKey: k)
            case .result: try c.encodeIfPresent(result, forKey: k)
            case .labelKey: try c.encodeIfPresent(labelKey, forKey: k)
            case .labelVars: try c.encodeIfPresent(labelVars, forKey: k)
            case .labelSub: try c.encodeIfPresent(labelSub, forKey: k)
            case .icon: try c.encodeIfPresent(icon, forKey: k)
            case .source: try c.encodeIfPresent(source, forKey: k)
            case .labelSubs: try c.encodeIfPresent(labelSubs, forKey: k)
            case .tone: try c.encodeIfPresent(tone, forKey: k)
            case .sizeKey: try c.encodeIfPresent(sizeKey, forKey: k)
            case .sizeVars: try c.encodeIfPresent(sizeVars, forKey: k)
            case .output: try c.encodeIfPresent(output, forKey: k)
            case .approvedBy: try c.encodeIfPresent(approvedBy, forKey: k)
            case .kv: try c.encodeIfPresent(kv, forKey: k)
            case .cmd: try c.encodeIfPresent(cmd, forKey: k)
            case .running: try c.encodeIfPresent(running, forKey: k)
            case .added: try c.encodeIfPresent(added, forKey: k)
            case .removed: try c.encodeIfPresent(removed, forKey: k)
            case .sub: try c.encodeIfPresent(sub, forKey: k)
            case .quiet: try c.encodeIfPresent(quiet, forKey: k)
            case .foldId: try c.encodeIfPresent(foldId, forKey: k)
            case .ms: try c.encodeIfPresent(ms, forKey: k)
            case .start: try c.encodeIfPresent(start, forKey: k)
            case .end: try c.encodeIfPresent(end, forKey: k)
            case .stopped: try c.encodeIfPresent(stopped, forKey: k)
            case .count: try c.encodeIfPresent(count, forKey: k)
            case .from: try c.encodeIfPresent(from, forKey: k)
            case .to: try c.encodeIfPresent(to, forKey: k)
            case .files: try c.encodeIfPresent(files, forKey: k)
            case .title: try c.encodeIfPresent(title, forKey: k)
            case .cards: try c.encodeIfPresent(cards, forKey: k)
            case .voice: try c.encodeIfPresent(voice, forKey: k)
            case .reactions: try c.encodeIfPresent(reactions, forKey: k)
            case .input: try c.encodeIfPresent(input, forKey: k)
            case .multi: try c.encodeIfPresent(multi, forKey: k)
            case .more: try c.encodeIfPresent(more, forKey: k)
            case .deciding: try c.encodeIfPresent(deciding, forKey: k)
            case .turnedBack: try c.encodeIfPresent(turnedBack, forKey: k)
            case .item: try c.encodeIfPresent(item, forKey: k)
            }
        }
    }
}
