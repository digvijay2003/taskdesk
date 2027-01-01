import XCTest
@testable import Dreamshift

/// The open chat's poll asks only for what changed (`since`): every case of web/chatdelta.cases.json, the same cases the
/// web (web/chatload.test.ts) and the Android app's ChatDeltaTest run. Rows are written "id/text".
final class ChatDeltaTests: XCTestCase {
    struct File: Decodable { var cases: [Case] }
    struct Case: Decodable {
        var name: String
        var list: [ChatEvent]; var events: [ChatEvent]; var removed: [String]; var start: Double?
        var want: [String]?
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ChatDeltaTests.self).url(forResource: "chatdelta.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        XCTAssertGreaterThanOrEqual(file.cases.count, 11)
        for c in file.cases {
            let got = ChatDelta.apply(c.list, events: c.events, removed: c.removed, start: c.start)
            XCTAssertEqual(got.map { $0.map { "\($0.id)/\($0.text ?? "")" } }, c.want, c.name)
        }
    }

    func testPathSendsTheVersionWithThePageQuery() {
        // The page's query goes along, so an older server that does not know `since` answers the page as before.
        XCTAssertEqual(API.eventsPath("t1", folded: true, limit: 300, since: "ab.12"), "/api/tasks/t1/events?folded=1&limit=300&item=2&since=ab.12")
        XCTAssertEqual(API.eventsPath("t1", folded: true, limit: 300, since: nil), "/api/tasks/t1/events?folded=1&limit=300&item=2")
    }

    func testDecodesADeltaAResetAndAPage() throws {
        let delta = try API.chatPoll(Data(#"{"events":[{"id":"a","at":1,"kind":"assistant","text":"hi"}],"removed":["b"],"version":"x.2"}"#.utf8), etag: nil)
        XCTAssertEqual(delta.delta?.events.map(\.id), ["a"])
        XCTAssertEqual(delta.delta?.removed, ["b"])
        XCTAssertEqual(delta.version, "x.2")
        XCTAssertNil(delta.events)
        let reset = try API.chatPoll(Data(#"{"reset":true,"version":"y.1"}"#.utf8), etag: nil)
        XCTAssertTrue(reset.reset)
        XCTAssertNil(reset.delta)
        // A server that ignores `since` answers the page: start again from it.
        let page = try API.chatPoll(Data(#"{"events":[{"id":"a","at":1,"kind":"assistant","text":"hi"}],"older":4,"from":"a","version":"x.3"}"#.utf8), etag: "e")
        XCTAssertNil(page.delta)
        XCTAssertEqual(page.events?.map(\.id), ["a"])
        XCTAssertEqual([page.older], [4])
        XCTAssertEqual(page.from, "a")
        XCTAssertEqual(page.version, "x.3")
        XCTAssertEqual(page.etag, "e")
        // A server from before pages: the plain list, no version (the poll never sends `since` then).
        let whole = try API.chatPoll(Data(#"[{"id":"a","at":1,"kind":"assistant","text":"hi"}]"#.utf8), etag: nil)
        XCTAssertEqual(whole.events?.map(\.id), ["a"])
        XCTAssertNil(whole.version)
    }
}
