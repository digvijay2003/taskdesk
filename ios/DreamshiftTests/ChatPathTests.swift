import XCTest
@testable import Dreamshift

/// File paths in the chat: every case of web/chatpath.cases.json, the same cases web/chatpath.test.ts and Android's
/// ChatPathTest run. A tap on such inline code opens the file in the local browser (TaskDetailView `openLink`).
final class ChatPathTests: XCTestCase {
    struct Cases: Decodable { var cases: [Case] }
    struct Case: Decodable {
        var text: String
        var path: String?
        var line: Int?
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ChatPathTests.self).url(forResource: "chatpath.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThan(cases.count, 20)
        for c in cases {
            let got = ChatPath.of(c.text)
            if let path = c.path {
                XCTAssertEqual(got, ChatPath.Hit(path: path, line: c.line), c.text)
            } else {
                XCTAssertNil(got, c.text)
            }
        }
    }

    func testLinkRoundTrip() throws {
        for p in ["~/work/My Plan.md", "/tmp/a&b.html", "web/App.tsx:120"] {
            let link = try XCTUnwrap(ChatPath.link(p))
            XCTAssertEqual(ChatPath.path(of: link), p)
        }
        XCTAssertNil(ChatPath.path(of: URL(string: "https://example.com/a.md")!))
    }

    func testPersonsPagesAreNoNews() {
        let agent = TaskPreview(url: "/local-browser/t/a.html", label: "a.html", at: 100)
        let mine = TaskPreview(url: "/local-browser/t/b.md", label: "b.md", at: 300, byPerson: true)
        XCTAssertNil(PreviewSeen.unseen([mine], seen: nil, since: 0))
        XCTAssertEqual(PreviewSeen.unseen([mine, agent], seen: nil, since: 0), agent)
        XCTAssertNil(PreviewSeen.unseen([mine, agent], seen: 100, since: 0))
    }
}
