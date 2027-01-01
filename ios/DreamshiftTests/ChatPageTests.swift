import XCTest
@testable import Dreamshift

/// The open chat loads its end only (`ChatModel.page`); a Bot's whole chat was 20 MB at every change (server eventsPage).
final class ChatPageTests: XCTestCase {
    func testPathAsksForAPageOfTheFoldedChat() {
        // `item=2`: the server sends each field once, as the item (ItemFields.swift, server/phoneitems.ts).
        XCTAssertEqual(API.eventsPath("t1", folded: true, limit: 300), "/api/tasks/t1/events?folded=1&limit=300&item=2")
        XCTAssertEqual(API.eventsPath("t1", folded: false, limit: 60), "/api/tasks/t1/events?limit=60&item=2")
        XCTAssertEqual(API.eventsPath("t1", folded: true, limit: nil), "/api/tasks/t1/events?folded=1&item=2")
        XCTAssertEqual(API.eventsPath("t1", folded: false, limit: nil), "/api/tasks/t1/events?item=2")
        // The page before an event (ChatModel.loadEarlier); without a limit there is no page to ask before.
        XCTAssertEqual(API.eventsPath("t1", folded: true, limit: 300, before: "a&b"), "/api/tasks/t1/events?folded=1&limit=300&before=a%26b&item=2")
        XCTAssertEqual(API.eventsPath("t1", folded: true, limit: nil, before: "a"), "/api/tasks/t1/events?folded=1&item=2")
    }

    /// Every request of web/chatwire.cases.json, the paths server/mobilewire.test.ts holds to their byte budgets (the
    /// same cases Android's ChatPageTest builds): the open chat and a chat loaded ahead ask for a page of the app's size.
    @MainActor func testBuildsEveryRequestOfTheSharedCases() throws {
        struct Cases: Decodable { var requests: [Req] }
        struct Req: Decodable {
            var name: String
            var app: String?
            var folded: Bool?
            var limit: Int?
            var before: String?
            var fold: String?
            var since: String?
            var delta: Bool?
            var path: String
        }
        let url = try XCTUnwrap(Bundle(for: ChatPageTests.self).url(forResource: "chatwire.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).requests
        XCTAssertGreaterThan(cases.count, 4)
        for c in cases where c.app == nil || c.app == "ios" {
            let got: String
            if c.path.hasPrefix("/api/tasks?") { got = API.listPath(delta: c.delta ?? false) }
            else if let fold = c.fold { got = API.foldPath("t1", fold: fold) }
            else { got = API.eventsPath("t1", folded: c.folded ?? false, limit: c.limit, before: c.before, since: c.since) }
            XCTAssertEqual(got, c.path, c.name)
        }
        XCTAssertEqual(cases.first { $0.name == "open chat" }?.limit, ChatModel.page)
        XCTAssertEqual(cases.first { $0.name == "chat loaded ahead" }?.limit, ChatModel.tail)
        // The open chat's poll (ChatModel's `api.chatPoll`) sends the open chat's page query along with `since`.
        XCTAssertEqual(cases.first { $0.name == "poll since" }?.limit, ChatModel.page)
    }

    func testDecodesAPageAndAServerFromBeforePages() throws {
        let page = try API.chatPage(Data(#"{"events":[{"id":"a","at":1,"kind":"assistant","text":"hi"}],"older":41,"version":"x.1","from":"a"}"#.utf8))
        XCTAssertEqual(page.events.map(\.id), ["a"])
        XCTAssertEqual(page.older, 41)
        XCTAssertEqual(page.from, "a")
        // An older server answers the whole chat as a plain list: nothing is before it.
        let whole = try API.chatPage(Data(#"[{"id":"a","at":1,"kind":"assistant","text":"hi"}]"#.utf8))
        XCTAssertEqual(whole.events.map(\.id), ["a"])
        XCTAssertEqual(whole.older, 0)
        XCTAssertNil(whole.from)
    }
}
