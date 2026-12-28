import SwiftUI

// Questions on a card (server/cardqa.ts; docs/cards.md "Questions on a card"): under an option of a question card, a
// next step of a done card or an option of a decision stack's card (or the whole stack card) the person's questions
// and the agent's answers, and the small field to ask one. "?" next to an option opens the field; return sends (empty:
// "Explain this option"). Nothing is picked; the card keeps its buttons. The web's CardQA.tsx is the same.

/// A question on a card and the agent's answer. `option`: the index of the option (or next step) it is about; nil: the
/// whole card. `a` nil: the agent has not answered yet.
struct CardQuestion: Codable, Equatable, Identifiable {
    var id: String
    var q: String
    var option: Int?
    var by: String?
    var at: Double
    var a: String?
    var aAt: Double?
    var media: [String]?
    var fromChat: Bool?

    /// Still without an answer (web: `!q.a`).
    var open: Bool { (a ?? "").isEmpty }
}

/// The person's message that asked it (a user event's `cardQ`): the card event, on a stack the card, and the question.
struct CardQRef: Codable, Equatable {
    var card: String
    var stackCard: String?
    var q: String
}

enum CardQA {
    /// The questions of one option (`option` a number), or of the whole card (`option` nil: questions without one).
    static func questions(_ qa: [CardQuestion]?, option: Int?) -> [CardQuestion] {
        (qa ?? []).filter { $0.option == option }
    }

    static func hasOpen(_ qa: [CardQuestion]?) -> Bool { (qa ?? []).contains(where: \.open) }
}

/// The questions and answers under an option or a card: a quiet indented thread, "You …" and the answer, or "The agent
/// answers…" with a pulsing dot while it has none.
struct QuestionThread: View {
    let qa: [CardQuestion]?
    let option: Int?

    var body: some View {
        let list = CardQA.questions(qa, option: option)
        if !list.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(list) { q in
                    VStack(alignment: .leading, spacing: 4) {
                        (Text(tr("You")).fontWeight(.semibold) + Text(" " + q.q))
                            .font(.caption).foregroundStyle(Palette.inkMuted)
                            .fixedSize(horizontal: false, vertical: true)
                        if let a = q.a, !a.isEmpty {
                            Markdown(text: a).font(.callout).foregroundStyle(Palette.ink)
                            if let m = q.media, !m.isEmpty { MediaList(paths: m) }
                        } else {
                            HStack(spacing: 6) {
                                PulseDot()
                                Text(tr("The agent answers…")).font(.caption).foregroundStyle(Palette.inkFaint)
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
            }
            .padding(.leading, 10)
            .overlay(alignment: .leading) { Rectangle().fill(Palette.line).frame(width: 2) }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(tr("Questions on this card"))
        }
    }
}

/// A small dot that pulses while the agent writes its answer. A Core Animation on the dot's layer (as `WorkWave` and
/// the shimmer): a SwiftUI `repeatForever` ran on the main thread on every frame, inside the open card, while the
/// person scrolled the chat. Reduce Motion: a still dot.
private struct PulseDot: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        PulseLayer(color: UIColor(PartColor.of(DotTone.info.token) ?? Palette.inkFaint), still: reduceMotion)
            .frame(width: Dot.side(.sm), height: Dot.side(.sm))
            .accessibilityHidden(true)
    }
}

private struct PulseLayer: UIViewRepresentable {
    let color: UIColor
    let still: Bool

    func makeUIView(context: Context) -> PulseView { PulseView() }
    func updateUIView(_ view: PulseView, context: Context) { view.update(color: color, still: still) }

    final class PulseView: UIView {
        private static let key = "pulse"
        private var still = false

        override func layoutSubviews() {
            super.layoutSubviews()
            layer.cornerRadius = bounds.height / 2
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            animate()
        }

        /// The color is a dynamic UIColor on `backgroundColor`, so dark mode resolves it by itself.
        func update(color: UIColor, still: Bool) {
            backgroundColor = color
            self.still = still
            animate()
        }

        private func animate() {
            guard window != nil, !still else {
                layer.removeAnimation(forKey: Self.key)
                layer.opacity = 1
                return
            }
            guard layer.animation(forKey: Self.key) == nil else { return }
            let pulse = CABasicAnimation(keyPath: "opacity")
            pulse.fromValue = 0.3
            pulse.toValue = 1
            pulse.duration = 0.8
            pulse.autoreverses = true
            pulse.repeatCount = .infinity
            pulse.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            layer.add(pulse, forKey: Self.key)
        }
    }
}

