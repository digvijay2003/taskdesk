import XCTest
@testable import Dreamshift

/// Who sees a proposal card: every case of web/takeover.cases.json, the same cases web/takeover.test.ts and Android's
/// TakeoverTest run. A Bot takeover offer only for the person it is offered to; every other proposal for everyone.
final class TakeoverTests: XCTestCase {
    struct Cases: Decodable { var cases: [Case]; var offered: [Offered] }
    struct Offered: Decodable {
        var name: String
        var ownerOffer: TaskItem.OwnerOffer?
        var status: String?
        var me: String?
        var offered: Bool
    }
    struct Case: Decodable {
        var name: String
        var proposal: ChatEvent.Proposal?
        var me: String?
        var shown: Bool
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: TakeoverTests.self).url(forResource: "takeover.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThan(cases.count, 5)
        for c in cases {
            XCTAssertEqual(Takeover.shown(c.proposal, me: c.me), c.shown, c.name)
        }
    }

    /// A handover offered to me heads my list (web/takeover.ts offeredToMe): every `offered` case.
    func testOfferedCases() throws {
        let url = try XCTUnwrap(Bundle(for: TakeoverTests.self).url(forResource: "takeover.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).offered
        XCTAssertGreaterThan(cases.count, 5)
        for c in cases {
            XCTAssertEqual(Takeover.offered(c.ownerOffer, status: c.status, me: c.me), c.offered, c.name)
        }
    }

    /// A budget card's `from` is a number (its old budget): the proposal still decodes, without a `from` person.
    func testBudgetFromIsNotAPerson() throws {
        let p = try JSONDecoder().decode(ChatEvent.Proposal.self, from: Data(#"{"kind":"budget","usd":50,"from":20}"#.utf8))
        XCTAssertEqual(p.kind, "budget")
        XCTAssertNil(p.from)
        let t = try JSONDecoder().decode(ChatEvent.Proposal.self, from: Data(#"{"kind":"takeover","to":"td-bob","from":"td-alice"}"#.utf8))
        XCTAssertEqual(t.to, "td-bob")
        XCTAssertEqual(t.from, "td-alice")
    }
}
