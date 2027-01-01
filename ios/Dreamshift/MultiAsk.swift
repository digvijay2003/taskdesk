import SwiftUI

// A card with several questions (ask_user `more`), like the web's DockPages (web/multiask.ts): one page per question,
// radio buttons or tick boxes, "Other" (its text typed in the reply box), Skip, Next / Submit and a tile per question.
// All answers go to the agent as one message in the web's format. The rules run every case of web/multiask.cases.json (MultiAskTests).

/// One question of the card (ask_user `more`, and the card's own question as page 1).
struct AskPage: Codable, Hashable {
    var question: String
    var options: [Option]
    var multi: Bool?
}

/// One page's state: the picked option indices, the Other text (`other` non-nil: Other is picked) and Skip.
struct AskPageState: Equatable, Codable {
    var picked: [Int] = []
    var other: String? = nil
    var skipped = false
}

/// What the person typed or picked on an open card (the pages of a card with several questions, a card's form), kept on
/// this phone per card like the reply box's draft (Drafts): leaving the task or closing the app never loses it. Only an
/// open card reads it back, so an answered card's draft does nothing; drafts older than 30 days go (web/carddraft.ts).
enum CardDrafts {
    private static let prefix = "carddraft."
    private static let keep: TimeInterval = 30 * 24 * 3600
    private struct Saved<T: Codable>: Codable { var t: Double; var v: T }
    private struct Stamp: Decodable { var t: Double }

    static func load<T: Codable>(_ id: String, _ part: String, as: T.Type) -> T? {
        guard let data = UserDefaults.standard.data(forKey: prefix + id + "." + part) else { return nil }
        return (try? JSONDecoder().decode(Saved<T>.self, from: data))?.v
    }

    /// Saves a part of card `id` (nil removes it) and drops drafts older than 30 days.
    static func save<T: Codable>(_ id: String, _ part: String, _ value: T?) {
        let d = UserDefaults.standard, key = prefix + id + "." + part, now = Date().timeIntervalSince1970
        if let value, let data = try? JSONEncoder().encode(Saved(t: now, v: value)) { d.set(data, forKey: key) } else { d.removeObject(forKey: key) }
        for (k, v) in d.dictionaryRepresentation() where k.hasPrefix(prefix) && k != key {
            let t = (v as? Data).flatMap { try? JSONDecoder().decode(Stamp.self, from: $0) }?.t ?? 0
            if now - t > keep { d.removeObject(forKey: k) }
        }
    }
}

/// The pages' draft: the shown page and each page's state.
struct PagesDraft: Codable { var at: Int; var states: [AskPageState] }

enum MultiAsk {
    /// The pages of a card: its own question first (reminders are not answers), then the `more` questions.
    static func pages(question: String, options: [Option], multi: Bool?, more: [AskPage]?) -> [AskPage] {
        let own = AskPage(question: question, options: options.filter { !$0.isRemind }, multi: multi)
        return [own] + (more ?? []).map { AskPage(question: $0.question, options: $0.options.filter { !$0.isRemind }, multi: $0.multi) }
    }

    static func pages(_ e: ChatEvent) -> [AskPage] { pages(question: e.question ?? "", options: e.options ?? [], multi: e.multi, more: e.more) }

    /// A card that shows as pages: it has `more` questions and options of its own (web Dock.tsx `paged`).
    static func paged(_ e: ChatEvent) -> Bool { !(e.more ?? []).isEmpty && (e.options ?? []).contains { !$0.isRemind } && e.proposal == nil }

    /// Picks option `i` (or Other, i = -1): a single-choice page keeps only it, a multi page toggles it.
    static func pick(_ page: AskPage, _ s: AskPageState, _ i: Int) -> AskPageState {
        if page.multi != true {
            return i < 0 ? AskPageState(picked: [], other: s.other ?? "", skipped: false) : AskPageState(picked: [i], other: nil, skipped: false)
        }
        var n = s
        n.skipped = false
        if i < 0 { n.other = s.other == nil ? "" : nil; return n }
        n.picked = s.picked.contains(i) ? s.picked.filter { $0 != i } : (s.picked + [i]).sorted()
        return n
    }

    private static func trim(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// A page counts as answered when it has a pick, a written Other, or was skipped.
    static func answered(_ s: AskPageState) -> Bool { s.skipped || !s.picked.isEmpty || !trim(s.other ?? "").isEmpty }

    /// What one page says: the picks' replies (or labels), the Other text, or "(skipped)".
    static func answer(_ page: AskPage, _ s: AskPageState) -> String {
        if s.skipped || !answered(s) { return "(skipped)" }
        var parts = s.picked.compactMap { page.options[safe: $0] }.map { trim(($0.reply?.isEmpty == false ? $0.reply! : $0.label)) }
        if let o = s.other, !trim(o).isEmpty { parts.append(trim(o)) }
        return parts.joined(separator: "; ")
    }

    private static func strip(_ q: String) -> String {
        q.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    }

    /// The one message to the agent: each question with its answer.
    static func text(_ pages: [AskPage], _ states: [AskPageState]) -> String {
        pages.enumerated().map { i, p in "\(i + 1). \(strip(p.question))\n→ \(answer(p, states[safe: i] ?? AskPageState()))" }.joined(separator: "\n\n")
    }

    /// The message Submit sends for this card (`text`): it repeats the questions, so it holds a "?" but answers the
    /// card; never a side question (web/multiask.ts `isPagedAnswer`).
    static func isPagedAnswer(_ e: ChatEvent, _ text: String) -> Bool {
        guard !(e.more ?? []).isEmpty else { return false }
        return text.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("1. \(strip(e.question ?? ""))\n→ ")
    }
}

/// The pages of a several-questions card in the dock (web Dock.tsx DockPages): the question, its options as radio
/// buttons or tick boxes and Other, then the decision stack's foot: Skip and Next / Submit, ← a tile per question →
/// (answered ones filled, the shown one framed); "2 / 3" sits in the question's corner. Other's text is typed in the
/// chat's reply box (CardTarget "Your answer · …"): sending it writes it as that question's answer and moves on (or
/// submits on the last one). Submit sends once.
struct DockPages: View {
    let event: ChatEvent
    let send: (String) -> Void
    /// The reply box's target key of the card (DockAskCard.key).
    var key: String = ""
    /// Points the reply box at the card (Other's own answer).
    var setTarget: (CardTarget) -> Void = { _ in }
    /// Takes the target away (only while it is still this card's).
    var clearTarget: (String?) -> Void = { _ in }
    @State private var at = 0
    @State private var states: [AskPageState] = []
    @State private var sent = false

    private var pages: [AskPage] { MultiAsk.pages(event) }

    var body: some View {
        let pages = pages
        let idx = min(at, pages.count - 1)
        let page = pages[idx]
        let st = states[safe: idx] ?? AskPageState()
        VStack(alignment: .leading, spacing: 10) {
            // The question, and where the person is in the corner ("2 / 3").
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(Markdown.inline(page.question)).font(.body.weight(.semibold)).foregroundStyle(Palette.ink)
                    .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text("\(idx + 1) / \(pages.count)").font(.caption.monospacedDigit()).foregroundStyle(Palette.inkFaint)
                    .fixedSize()
                    .accessibilityLabel(tr("Question {n} of {of}", ["n": idx + 1, "of": pages.count]))
            }
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(page.options.enumerated()), id: \.offset) { k, o in
                    row(page, st, k, label: o.label, description: o.description)
                }
                row(page, st, -1, label: tr("Other"), description: otherText(st))
            }
            foot(idx, last: idx == pages.count - 1, ok: MultiAsk.answered(st))
        }
        .onAppear {
            guard states.count != pages.count else { return }
            // Goes on where it was: the picks, Other texts and the page stay as a draft of this card (CardDrafts).
            if let d = CardDrafts.load(event.id, "pages", as: PagesDraft.self), d.states.count == pages.count {
                states = d.states
                at = max(0, min(pages.count - 1, d.at))
            } else {
                states = pages.map { _ in AskPageState() }
            }
        }
        .onChange(of: states) { _, _ in keepDraft() }
        .onChange(of: at) { _, _ in keepDraft() }
    }

    /// Under Other: its text, or where to type it.
    private func otherText(_ st: AskPageState) -> String? {
        guard let o = st.other else { return nil }
        let t = o.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? tr("Type it in the reply box below") : t
    }

    private func keepDraft() {
        guard states.count == pages.count else { return }
        let touched = at > 0 || states.contains { $0.skipped || !$0.picked.isEmpty || $0.other != nil }
        CardDrafts.save(event.id, "pages", touched ? PagesDraft(at: at, states: states) : nil)
    }

    @ViewBuilder private func row(_ page: AskPage, _ st: AskPageState, _ k: Int, label: String, description: String?) -> some View {
        let on = k < 0 ? st.other != nil : st.picked.contains(k)
        let multi = page.multi == true
        Button { choose(page, st, k) } label: {
            HStack(alignment: .center, spacing: 10) {
                if multi { Checkbox(on: on, style: .title3) } else {
                    Image(systemName: on ? "largecircle.fill.circle" : "circle").font(.title3).foregroundStyle(on ? Palette.ink : Palette.inkFaint)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading)
                        .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                    if let d = description, !d.isEmpty {
                        Text(d).font(.caption).opacity(0.72).multilineTextAlignment(.leading)
                            .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            .foregroundStyle(Palette.ink)
            .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(on ? Palette.ink : Palette.line, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// Centred under the question: Skip and Next / Submit, the tiles between ← and →, and where the person is.
    private func foot(_ idx: Int, last: Bool, ok: Bool) -> some View {
        VStack(spacing: 10) {
            HStack(spacing: 8) {
                Button { next(skip: true) } label: { CardFootLabel(tr("Skip")) }
                    .cardFoot()
                    .disabled(sent)
                    .accessibilityHint(tr("Skip this question"))
                Button { next(skip: false) } label: { CardFootLabel(sent ? tr("Sent") : last ? tr("Submit") : tr("Next##step")) }
                    .cardFoot(primary: true)
                    .disabled(!ok || sent)
                    .accessibilityHint(last ? tr("Send all answers") : tr("Next question"))
            }
            HStack(spacing: 4) {
                navButton("chevron.left", label: tr("Previous question"), off: idx == 0) { go(idx - 1) }
                tiles(idx)
                navButton("chevron.right", label: tr("Next question"), off: last) { go(idx + 1) }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 10)
        .overlay(alignment: .top) { CardRowLine() }
    }

    private func navButton(_ icon: String, label: String, off: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.body.weight(.semibold))
                .frame(width: 36, height: 36)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .foregroundStyle(Palette.inkMuted)
        .disabled(off).opacity(off ? 0.3 : 1)
        .accessibilityLabel(label)
    }

    /// One tile per question: answered ones filled (a skipped one faint), the shown one framed. A tap shows it.
    private func tiles(_ idx: Int) -> some View {
        let pages = pages
        let row = HStack(spacing: 4) {
            ForEach(Array(pages.enumerated()), id: \.offset) { i, p in
                let s = states[safe: i] ?? AskPageState()
                let done = MultiAsk.answered(s)
                let cur = i == idx
                let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
                Button { withAnimation(Motion.tap) { go(i) } } label: {
                    Text(String(i + 1)).font(.caption.weight(.semibold).monospacedDigit())
                        .foregroundStyle(done && s.skipped ? Palette.inkFaint : Palette.ink)
                        .frame(width: 28, height: 28)
                        .background(done ? Palette.surfaceStrong : Palette.surface, in: shape)
                        .overlay(shape.strokeBorder(cur ? Palette.ink : Palette.line, lineWidth: cur ? 2 : 1))
                        .contentShape(shape)
                }
                .buttonStyle(PressableStyle())
                .accessibilityLabel(tr("Question {n}", ["n": i + 1]))
                .accessibilityHint(FoldedCard.plainLine(p.question))
                .accessibilityAddTraits(cur ? .isSelected : [])
            }
        }
        .padding(.vertical, 2)
        return ViewThatFits(in: .horizontal) {
            row
            ScrollView(.horizontal, showsIndicators: false) { row.padding(.horizontal, 2) }
        }
    }

    /// Picks option `k` (or Other, k = -1) on the shown page, from the newest state (two quick taps both count). Other
    /// points the reply box at the card for its own answer; taking it off takes that away.
    private func choose(_ page: AskPage, _ st: AskPageState, _ k: Int) {
        let idx = min(at, pages.count - 1)
        let s = MultiAsk.pick(page, states[safe: idx] ?? st, k)
        withAnimation(.snappy) { update { $0 = MultiAsk.pick(page, $0, k) } }
        guard k < 0 else { return }
        if s.other != nil { writeOther(idx) } else { clearTarget(key) }
    }

    /// Other's own answer is typed in the chat's reply box: sending it writes it here and moves on.
    private func writeOther(_ n: Int) {
        guard let p = pages[safe: n] else { return }
        let q = String(p.question.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).prefix(48))
        setTarget(CardTarget(label: tr("Your answer · {q}", ["q": q]), card: key) { text in
            finish(n, AskPageState(picked: p.multi == true ? (states[safe: n]?.picked ?? []) : [], other: text, skipped: false))
            return .taken
        })
    }

    /// Changes the shown page's state (from the newest state: two quick taps in a row both count).
    private func update(_ f: (inout AskPageState) -> Void) {
        let n = pages.count
        if states.count != n { states = Array(repeating: AskPageState(), count: n) }
        f(&states[min(at, n - 1)])
    }

    private func go(_ to: Int) {
        at = max(0, min(pages.count - 1, to))
    }

    /// Moves on from page `from` with its state `s`; on the last page the answers go out together.
    private func finish(_ from: Int, _ s: AskPageState) {
        guard !sent else { return }
        let pages = pages
        var all = states.count == pages.count ? states : Array(repeating: AskPageState(), count: pages.count)
        guard all.indices.contains(from) else { return }
        all[from] = s
        states = all
        if from < pages.count - 1 { go(from + 1); return }
        sent = true
        clearTarget(key)
        send(MultiAsk.text(pages, all))
    }

    private func next(skip: Bool) {
        let idx = min(at, pages.count - 1)
        finish(idx, skip ? AskPageState(skipped: true) : (states[safe: idx] ?? AskPageState()))
    }
}
