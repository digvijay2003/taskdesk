import XCTest
@testable import Dreamshift

/// The open card folds to one line once the person sends something while it stays open: every case of
/// web/cardfold.cases.json, the same cases web/dock.test.ts runs against sentAfterCard and cardFolded (web/dock.ts), and
/// what each folded card's row shows ("line", foldLine).
final class CardFoldTests: XCTestCase {
    struct Cases: Decodable { var sent: [Sent]; var folded: [Folded] }
    struct Sent: Decodable { var name: String; var card: String; var n: Int; var events: [Event] }
    /// A chat event of a case; `hidden` ones are left out, as the phone listener leaves out rewound events.
    struct Event: Decodable {
        var event: ChatEvent
        var hidden: String?
        init(from decoder: Decoder) throws {
            event = try ChatEvent(from: decoder)
            hidden = try decoder.container(keyedBy: Key.self).decodeIfPresent(String.self, forKey: .hidden)
        }
        enum Key: String, CodingKey { case hidden }
    }
    struct Opened: Decodable { var id: String; var n: Int }
    struct Folded: Decodable { var name: String; var card: String; var sent: Int; var fold: String?; var opened: Opened?; var folded: Bool }

    /// "line": what a card folded in the chat shows (web/dock.ts `foldLine`, CardFold.line). The cases leave out a next
    /// step's `kind` (the web reads only its label); the app's NextStep needs one, so the test adds "here".
    func testFoldLineCases() throws {
        let url = try XCTUnwrap(Bundle(for: CardFoldTests.self).url(forResource: "cardfold.cases", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let lines = try XCTUnwrap(root["line"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(lines.count, 10)
        struct Answer: Decodable { var picked: [Int]; var note: String }
        for c in lines {
            let name = c["name"] as? String ?? "?"
            var card = try XCTUnwrap(c["card"] as? [String: Any], name)
            if let steps = card["nextSteps"] as? [[String: Any]] {
                card["nextSteps"] = steps.map { s in var s = s; if s["kind"] == nil { s["kind"] = "here" }; return s }
            }
            let event = try JSONDecoder().decode(ChatEvent.self, from: JSONSerialization.data(withJSONObject: card))
            let answer: Answer? = try (c["answer"] as? [String: Any]).map { try JSONDecoder().decode(Answer.self, from: JSONSerialization.data(withJSONObject: $0)) }
            let want = try JSONDecoder().decode(FoldLine.self, from: JSONSerialization.data(withJSONObject: try XCTUnwrap(c["line"], name)))
            XCTAssertEqual(CardFold.line(event, answer: answer.map { (picked: $0.picked, note: $0.note) }), want, name)
        }
    }

    func testSharedCases() throws {
        let url = try XCTUnwrap(Bundle(for: CardFoldTests.self).url(forResource: "cardfold.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
        XCTAssertGreaterThanOrEqual(cases.sent.count, 5)
        for c in cases.sent {
            let events = c.events.filter { $0.hidden == nil }.map(\.event)
            XCTAssertEqual(CardFold.sentAfter(events, card: c.card), c.n, c.name)
        }
        for c in cases.folded {
            XCTAssertEqual(CardFold.folded(card: c.card, sent: c.sent, fold: c.fold, opened: c.opened.map { (id: $0.id, n: $0.n) }), c.folded, c.name)
        }
    }
}
