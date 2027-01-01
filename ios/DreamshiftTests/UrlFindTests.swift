import XCTest
@testable import Dreamshift

/// Where a web address ends: every case of web/urlfind.cases.json, the same cases web/urlfind.test.ts runs for the web.
final class UrlFindTests: XCTestCase {
    struct Cases: Decodable {
        struct Found: Decodable { var name: String; var text: String; var url: String }
        struct End: Decodable { var url: String; var md: Bool; var out: String }
        var found: [Found]; var ends: [End]
    }

    func testCases() throws {
        let file = try XCTUnwrap(Bundle(for: UrlFindTests.self).url(forResource: "urlfind.cases", withExtension: "json"))
        let c = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: file))
        let find = try NSRegularExpression(pattern: "https?://" + UrlFind.char("<>") + "+")
        for f in c.found {
            let ns = f.text as NSString
            let m = find.firstMatch(in: f.text, range: NSRange(location: 0, length: ns.length))
            XCTAssertEqual(m.map { UrlFind.end(ns.substring(with: $0.range)) }, f.url, f.name)
        }
        for e in c.ends { XCTAssertEqual(UrlFind.end(e.url, md: e.md), e.out, e.url) }
    }

    /// The chat's link list ends a link at a right-to-left mark too (#7681).
    func testChatLinksEndAtDirectionMarks() {
        let zoom = "https://us02web.zoom.us/j/123456789?pwd=a%2Bb"
        let evs = [ChatEvent(id: "a1", at: 1, kind: "assistant", text: "انضم \u{200E}\(zoom)\u{200F}، الآن")]
        XCTAssertEqual(ChatLinks.extract(evs).map(\.url), [zoom])
    }
}
