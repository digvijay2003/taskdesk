import XCTest
@testable import Dreamshift

/// Card parts: every case of web/cardparts.cases.json, the same cases web/cardparts.test.ts runs for the web.
final class CardPartsTests: XCTestCase {
    struct Cases: Decodable {
        struct Link: Decodable { var name: String; var src: String; var url: String?; var label: String? }
        struct Place: Decodable { var url: String; var place: String }
        struct Callout: Decodable { var name: String; var text: String; var kind: String?; var rest: String? }
        struct Fields: Decodable { var name: String; var fields: [String]; var values: [String]; var reply: String }
        struct Site: Decodable { var url: String; var site: String }
        struct RowUrls: Decodable { var name: String; var text: String; var urls: [String] }
        struct QuoteCopy: Decodable { var name: String; var md: String; var copy: String }
        struct QuoteSources: Decodable { var name: String; var md: String; var sources: [String] }
        var links: [Link]; var places: [Place]; var callouts: [Callout]; var fields: [Fields]; var sites: [Site]; var rowUrls: [RowUrls]; var quoteCopy: [QuoteCopy]; var quoteSources: [QuoteSources]
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: CardPartsTests.self).url(forResource: "cardparts.cases", withExtension: "json"))
        let c = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
        for l in c.links {
            let got = CardParts.linkLine(l.src)
            if let u = l.url { XCTAssertEqual(got, CardParts.LinkLine(url: u, label: l.label ?? ""), l.name) } else { XCTAssertNil(got, l.name) }
        }
        for p in c.places { XCTAssertEqual(CardParts.linkPlace(p.url), p.place, p.url) }
        for s in c.sites { XCTAssertEqual(CardParts.siteOf(s.url), s.site, s.url) }
        for k in c.callouts {
            let got = CardParts.calloutOf(k.text)
            if let kind = k.kind { XCTAssertEqual(got?.kind.rawValue, kind, k.name); XCTAssertEqual(got?.rest, k.rest, k.name) } else { XCTAssertNil(got, k.name) }
        }
        for f in c.fields { XCTAssertEqual(CardParts.fieldsReply(f.fields, f.values), f.reply, f.name) }
        for r in c.rowUrls { XCTAssertEqual(CardParts.linkRowUrls([r.text]).sorted(), r.urls, r.name) }
        for q in c.quoteCopy { XCTAssertEqual(CardParts.quoteCopy(q.md), q.copy, q.name) }
        for q in c.quoteSources { XCTAssertEqual(CardParts.quoteSources(q.md), q.sources, q.name) }
    }

    /// The form's focus rules (web Dock.tsx CardFieldRow: first empty field, ↵ moves on).
    func testFormFocus() {
        XCTAssertEqual(CardParts.firstEmptyField(["a", " ", ""]), 1)
        XCTAssertNil(CardParts.firstEmptyField(["a", "b"]))
        XCTAssertEqual(CardParts.autofocusField(["a", ""], typing: false), 1)
        XCTAssertNil(CardParts.autofocusField(["a", ""], typing: true), "no focus while the person types elsewhere")
        XCTAssertNil(CardParts.autofocusField(["a", "b"], typing: false))
        XCTAssertEqual(CardParts.afterField(0, values: ["a", "", "c", ""], hasOptions: false), .field(1))
        XCTAssertEqual(CardParts.afterField(1, values: ["a", "b", "c", ""], hasOptions: false), .field(3))
        XCTAssertEqual(CardParts.afterField(1, values: ["a", "b", "c", "d"], hasOptions: false), .field(2))
        XCTAssertEqual(CardParts.afterField(2, values: ["a", "b", "c"], hasOptions: false), .send)
        XCTAssertEqual(CardParts.afterField(2, values: ["a", "b", "c"], hasOptions: true), .done)
    }
}
