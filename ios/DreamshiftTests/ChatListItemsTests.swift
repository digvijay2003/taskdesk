import XCTest
@testable import Dreamshift

/// Pure tests for `ChatListItems.make` (ordering, duplicate dropping, tail presence) and `ChatListItems.changedRows`.
final class ChatListItemsTests: XCTestCase {
    func testOrderingAndTailPresenceMatchVStack() {
        let rows: [ChatRow] = [
            .event(ChatEvent(id: "u1", at: 1, kind: "user", text: "Hi")),
            .event(ChatEvent(id: "a1", at: 2, kind: "assistant", text: "Hello")),
        ]
        let items = ChatListItems.make(
            rows: rows,
            showSkeleton: true,
            showLoadFailed: true,
            working: true,
            limit: true,
            resume: true,
            replyArchive: true,
            cardId: "card-1"
        )
        XCTAssertEqual(items, [
            .skeleton,
            .loadFailed,
            .row("u1"),
            .row("a1"),
            .stream,
            .working,
            .limit,
            .resume,
            .replyArchive,
            .card("card-1"),
        ])
    }

    func testDuplicatesAreDroppedKeepingLastOccurrence() {
        let rows: [ChatRow] = [
            .event(ChatEvent(id: "e1", at: 1, kind: "user", text: "First")),
            .event(ChatEvent(id: "e2", at: 2, kind: "assistant", text: "Mid")),
            .event(ChatEvent(id: "e1", at: 3, kind: "user", text: "Second")),
        ]
        var reported: [String] = []
        let items = ChatListItems.make(
            rows: rows,
            showSkeleton: false,
            showLoadFailed: false,
            working: false,
            limit: false,
            resume: false,
            replyArchive: false,
            cardId: nil,
            onDuplicate: { reported.append($0) }
        )
        XCTAssertEqual(reported, ["e1"])
        XCTAssertEqual(items, [.row("e2"), .row("e1"), .stream])
    }

    func testChangedRowsReportsOnlyMutatedRowsOrInputs() {
        let r1 = ChatRow.event(ChatEvent(id: "e1", at: 1, kind: "user", text: "Same"))
        let r2 = ChatRow.event(ChatEvent(id: "e2", at: 2, kind: "assistant", text: "Old"))
        let r2New = ChatRow.event(ChatEvent(id: "e2", at: 2, kind: "assistant", text: "New"))
        let r3 = ChatRow.event(ChatEvent(id: "e3", at: 3, kind: "assistant", text: "Find me"))

        let items: [ChatListItem] = [.row("e1"), .row("e2"), .row("e3"), .stream]
        let oldRows = ["e1": r1, "e2": r2, "e3": r3]
        let newRows = ["e1": r1, "e2": r2New, "e3": r3]

        let plain = ChatRowInputs()
        var hit = ChatRowInputs()
        hit.findHit = true

        let changed = ChatListItems.changedRows(
            in: items,
            oldRows: oldRows,
            newRows: newRows,
            oldInputs: ["e1": plain, "e2": plain, "e3": plain],
            newInputs: ["e1": plain, "e2": plain, "e3": hit]
        )
        XCTAssertEqual(changed, [.row("e2"), .row("e3")])
    }
}
