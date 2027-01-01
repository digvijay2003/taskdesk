import XCTest
@testable import Dreamshift

/// Elements picked in the local browser (or, in older messages, the preview), read back from a message: every case of web/picker.cases.json, the same cases
/// web/picker.test.ts runs against splitPicks (web/picker.ts).
final class PicksTests: XCTestCase {
    struct Cases: Decodable { var cases: [Case] }
    struct Case: Decodable { var name: String; var text: String; var body: String; var picks: [PickedBlock.Shown] }

    func testSharedCases() throws {
        let url = try XCTUnwrap(Bundle(for: PicksTests.self).url(forResource: "picker.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(cases.count, 5)
        for c in cases {
            let got = PickedBlock.split(c.text)
            XCTAssertEqual(got.body, c.body, c.name)
            XCTAssertEqual(got.picks, c.picks, c.name)
        }
    }

    /// The block's lines for a pick (web/picker.ts pickLines): the `lines` cases, from a pick of the preview's script or a
    /// server browser one.
    func testSharedLines() throws {
        struct Lines: Decodable { var lines: [Line] }
        struct Line: Decodable { var name: String; var n: Int; var pick: BrowserPick?; var info: ServerPick?; var lines: [String] }
        let url = try XCTUnwrap(Bundle(for: PicksTests.self).url(forResource: "picker.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Lines.self, from: Data(contentsOf: url)).lines
        XCTAssertGreaterThanOrEqual(cases.count, 4)
        for c in cases {
            let pick = try XCTUnwrap(c.pick ?? c.info.map(BrowserPick.init(server:)), c.name)
            XCTAssertEqual(PickedBlock.lines(pick, n: c.n), c.lines, c.name)
        }
    }

    func testHeadMatchesTheWeb() {
        XCTAssertEqual(PickedBlock.head, "Elements picked in the local browser (each one's screenshot is the image named):")
    }
}

/// Where a preview loads from the phone, and what its row says (Previews.swift).
final class PreviewLinkTests: XCTestCase {
    func testDreamshiftFilesLoadFromTheFilesListener() {
        // The web view loads them from the node's loopback listener (PreviewListeners), never from the network.
        XCTAssertEqual(PreviewLink.resolve("/preview/abcdefghijklmnopqrstuv/index.html", paired: true),
                       .files("/preview/abcdefghijklmnopqrstuv/index.html"))
        XCTAssertEqual(PreviewLink.resolve("/local-browser/abcdefghijklmnopqrstuv/a.mp4?t=1#x", paired: true),
                       .files("/local-browser/abcdefghijklmnopqrstuv/a.mp4?t=1#x"))
        XCTAssertEqual(PreviewLink.resolve("/preview/abcdefghijklmnopqrstuv/", paired: false), .note(PreviewLink.unknown))
        // A path that climbs out of the files is no page.
        XCTAssertEqual(PreviewLink.resolve("/local-browser/abc/../../api/tasks", paired: true), .note(PreviewLink.unknown))
    }

    func testSharesLoadFromTheirOwnListener() {
        let id = "0123456789abcdef"
        XCTAssertEqual(PreviewLink.resolve("taskdesk://netshare/\(id)/app?x=1#top", paired: true), .share(id: id, page: "/app?x=1#top"))
        XCTAssertEqual(PreviewLink.resolve("taskdesk://netshare/\(id)", paired: true).target, .share(id: id, page: "/"))
        XCTAssertEqual(PreviewLink.resolve("taskdesk://netshare/\(id)", paired: false), .note(PreviewLink.unknown))
        XCTAssertEqual(PreviewLink.resolve("https://x.example/", paired: true).target, .web(URL(string: "https://x.example/")!))
        XCTAssertNil(PreviewLink.resolve("http://localhost:5173/", paired: true).target)
    }

    func testWebPagesLoadAsTheyAre() {
        let u = "https://box.example.com:8443/versions.html"
        XCTAssertEqual(PreviewLink.resolve(u, paired: true), .web(URL(string: u)!))
        XCTAssertEqual(PreviewLink.resolve("https://claude.ai/public/artifacts/x", paired: true), .web(URL(string: "https://claude.ai/public/artifacts/x")!))
    }

    func testThePersonsComputerIsANote() {
        for u in ["http://localhost:5173/", "http://127.0.0.1:3000/x", "http://[::1]:8080/", "http://app.localhost/", "http://0.0.0.0:4000"] {
            XCTAssertEqual(PreviewLink.resolve(u, paired: true), .note(PreviewLink.onComputer), u)
        }
        XCTAssertEqual(PreviewLink.resolve("file:///tmp/x.html", paired: true), .note(PreviewLink.unknown))
        XCTAssertEqual(PreviewLink.resolve("not a url", paired: true), .note(PreviewLink.unknown))
    }

    func testRowText() {
        XCTAssertEqual(PreviewLink.name(url: "https://x.example/a", label: " Pricing v2 "), "Pricing v2")
        XCTAssertEqual(PreviewLink.name(url: "https://box.example.com:8443/versions.html", label: ""), "box:8443/versions.html")
        XCTAssertEqual(PreviewLink.detail("/preview/abcdefghijklmnopqrstuv/docs/My%20Plan.md"), "docs/My Plan.md")
        XCTAssertEqual(PreviewLink.detail("/preview/abcdefghijklmnopqrstuv/"), "Files of this chat")
        let now = 1_800_000_000_000.0
        XCTAssertEqual(PreviewLink.ago(now - 10_000, now: now), "now")
        XCTAssertEqual(PreviewLink.ago(now - 5 * 60_000, now: now), "5 min")
        XCTAssertEqual(PreviewLink.ago(now - 2 * 3_600_000, now: now), "2 h")
        XCTAssertEqual(PreviewLink.ago(now - 3 * 86_400_000, now: now), "3 d")
    }

    func testTaskListReadsPreviews() throws {
        let json = #"{"id":"t","title":"x","cwd":"/tmp","status":"input","busy":false,"updatedAt":1,"previews":[{"url":"/preview/abcdefghijklmnopqrstuv/","label":"Plan","at":5},{"url":"https://x.example/"}]}"#
        let t = try JSONDecoder().decode(TaskItem.self, from: Data(json.utf8))
        XCTAssertEqual(t.previews?.count, 2)
        XCTAssertEqual(t.previews?[1].label, "")
    }
}
