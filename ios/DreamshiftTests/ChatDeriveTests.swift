import XCTest
@testable import Dreamshift

/// The open chat works its derived values out off the main actor for local changes too (ChatModel.derive), and an
/// older pass never replaces a newer one (DeriveOrder).
final class ChatDeriveTests: XCTestCase {
    func testAPassShowsOnlyWhenNothingChangedSinceItBegan() {
        var o = DeriveOrder()
        XCTAssertNil(o.next(), "nothing asked for")
        o.request()
        let first = o.next()
        XCTAssertEqual(first, 1)
        o.request() // a tap while the pass runs
        XCTAssertFalse(o.finished(first!), "older than the newest change: dropped")
        let second = o.next()
        XCTAssertEqual(second, 2, "the newest values are worked out again, once")
        XCTAssertTrue(o.finished(second!))
        XCTAssertNil(o.next())
        XCTAssertFalse(o.finished(second!), "shown once")
    }

    func testALoadShownMeanwhileEndsThePassUnderWay() {
        var o = DeriveOrder()
        o.request()
        let t = o.next()!
        o.superseded() // a newer load was shown with its own pass of the newest values
        XCTAssertFalse(o.finished(t), "the older local pass never replaces the newer load")
        XCTAssertNil(o.next(), "nothing left to work out")
        o.request()
        XCTAssertNotNil(o.next(), "a change after it asks again")
    }

    func testManyChangesInOneTurnAreOnePass() {
        var o = DeriveOrder()
        for _ in 0..<5 { o.request() }
        let t = o.next()!
        XCTAssertTrue(o.finished(t))
        XCTAssertNil(o.next())
    }

    /// The numbers in the PR text: a local change runs the one pass 0 times on the main actor (before: once per
    /// change), and changes in one turn are worked out together.
    @MainActor
    func testLocalChangesNeverRunThePassOnTheMainActor() async {
        let chat = ChatModel(taskId: "derive-test-\(UUID().uuidString)", store: Store())
        XCTAssertEqual(chat.passes.main, 1, "only the first look of the chat")
        let sending = ChatOutgoing(event: ChatEvent(id: "local-1", at: 1, kind: "user", text: "On my way", by: "person"), before: 0)
        chat.outbox = [sending]
        chat.repliedCards.insert("card-1")
        chat.closedStacks["stack-1"] = "Closed by you"
        chat.setPendingPick(stackId: "stack-1", cardId: "c1", pick: .init(option: 0, label: "Yes", note: nil, skip: nil, rev: 1, at: 1))
        XCTAssertFalse(chat.d.rows.contains { $0.id == "local-1" }, "not worked out on the main actor in this turn")
        await chat.settled()
        XCTAssertEqual(chat.d.rows.map(\.id), ["local-1"])
        XCTAssertEqual(chat.passes.main, 1, "no pass on the main actor")
        XCTAssertLessThan(chat.passes.off, 4, "four changes in one turn: worked out together")
    }
}
