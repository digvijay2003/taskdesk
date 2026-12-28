import XCTest
@testable import Dreamshift

/// A card with several questions (ask_user `more`): every case of web/multiask.cases.json, the same cases
/// web/multiask.test.ts and the Android app's MultiAskTest run.
final class MultiAskTests: XCTestCase {
    struct Cases: Decodable {
        var ask: Ask
        var pages: [PageCase]
        var picks: [Pick]
        var answers: [AnswerCase]
        struct Ask: Decodable { var question: String; var options: [Option]; var more: [AskPage] }
        struct PageCase: Decodable { var question: String; var labels: [String]; var multi: Bool }
        struct Pick: Decodable {
            var name: String; var page: Int; var picks: [Int]; var other: String?; var again: Bool?
            var picked: [Int]; var otherOn: Bool; var answered: Bool; var answer: String
        }
        struct State: Decodable { var picked: [Int]; var other: String?; var skipped: Bool }
        struct AnswerCase: Decodable { var name: String; var states: [State]; var text: String }
    }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: MultiAskTests.self).url(forResource: "multiask.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    /// The cases' card as the server's event (`ask` with an id, time and kind).
    private func card(_ c: Cases) -> ChatEvent {
        let url = Bundle(for: MultiAskTests.self).url(forResource: "multiask.cases", withExtension: "json")!
        let raw = try! JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        var ask = raw["ask"] as! [String: Any]
        ask["id"] = "a1"; ask["at"] = 1; ask["kind"] = "ask"
        return try! JSONDecoder().decode(ChatEvent.self, from: JSONSerialization.data(withJSONObject: ask))
    }

    private func pages(_ c: Cases) -> [AskPage] { MultiAsk.pages(question: c.ask.question, options: c.ask.options, multi: nil, more: c.ask.more) }

    func testPages() throws {
        let c = try cases()
        let p = pages(c)
        XCTAssertEqual(p.map(\.question), c.pages.map(\.question))
        XCTAssertEqual(p.map { $0.options.map(\.label) }, c.pages.map(\.labels))
        XCTAssertEqual(p.map { $0.multi == true }, c.pages.map(\.multi))
    }

    func testPickCases() throws {
        let c = try cases()
        XCTAssertGreaterThanOrEqual(c.picks.count, 8)
        for k in c.picks {
            let page = pages(c)[k.page]
            var s = AskPageState()
            for i in k.picks { s = MultiAsk.pick(page, s, i) }
            if let o = k.other, s.other != nil { s.other = o }
            if k.again == true { s = MultiAsk.pick(page, s, -1) }
            XCTAssertEqual(s.picked, k.picked, k.name)
            XCTAssertEqual(s.other != nil, k.otherOn, k.name)
            XCTAssertEqual(MultiAsk.answered(s), k.answered, k.name)
            XCTAssertEqual(MultiAsk.answer(page, s), k.answer, k.name)
        }
    }

    func testAnswerCases() throws {
        let c = try cases()
        for k in c.answers {
            let states = k.states.map { AskPageState(picked: $0.picked, other: $0.other, skipped: $0.skipped) }
            XCTAssertEqual(MultiAsk.text(pages(c), states), k.text, k.name)
            XCTAssertTrue(MultiAsk.isPagedAnswer(card(c), k.text), k.name)
            XCTAssertFalse(PastAnswer.sideQuestion(card: card(c), text: k.text), k.name)
        }
    }

    /// The card decodes `more` from the server's event; only a card with options of its own shows as pages.
    func testPagedFromEvent() throws {
        let json = #"{"id":"a1","at":1,"kind":"ask","question":"Q?","options":[{"label":"A"}],"more":[{"question":"R?","options":[{"label":"B"}],"multi":true}]}"#
        let e = try JSONDecoder().decode(ChatEvent.self, from: Data(json.utf8))
        XCTAssertTrue(MultiAsk.paged(e))
        XCTAssertEqual(MultiAsk.pages(e).count, 2)
        var plain = e
        plain.more = nil
        XCTAssertFalse(MultiAsk.paged(plain))
    }
}
