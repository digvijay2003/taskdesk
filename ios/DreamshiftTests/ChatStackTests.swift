import XCTest
@testable import Dreamshift

/// What one chat event costs on a thread's stack. `ChatModel.compute` runs on a worker of the cooperative pool (512 KB
/// of stack) and copies events through deep helpers (TurnFold.rows → groupFileOverlaps → editedFilesOf); in the Debug
/// build every copy takes its own slot. When `ChatItem` was inline (#8420 made its largest case bigger), opening a large
/// chat overflowed that stack. Gen/ChatItem.swift is `indirect` now (scripts/gen-contracts.ts) and the fields only cards
/// use sit in one box (ChatEventCoding.swift); these tests keep it so (.claude/rules/chat-items.md).
final class ChatStackTests: XCTestCase {
    func testTheItemIsOnePointerInTheEvent() {
        XCTAssertLessThanOrEqual(MemoryLayout<ChatItem?>.size, MemoryLayout<UnsafeRawPointer>.size,
                                 "ChatItem must stay `indirect` (scripts/gen-contracts.ts)")
    }

    func testAnEventStaysSmall() {
        // 1,296 bytes (1,880 with the item inline, 1,536 before the card's fields went into their box and a fold row's
        // times onto the event); the budget leaves ~5% for a few small fields. A new field that only cards use goes into
        // `ChatEvent.CardFields` (ChatEventCoding.swift), not inline in every row.
        let size = MemoryLayout<ChatEvent>.size
        XCTAssertLessThanOrEqual(size, 1_360, "ChatEvent is \(size) bytes; every row of every chat pays it on the stack")
        XCTAssertLessThanOrEqual(MemoryLayout<ChatEvent.CardBox?>.size, MemoryLayout<UnsafeRawPointer>.size,
                                 "the card's fields stay one pointer in the event")
    }

    /// Every row kind of shared/items/itemonly.cases.json (tools, edits, cards, stacks, notes), many turns of them.
    private func bigChat(turns: Int = 80) throws -> [ChatEvent] {
        let url = try XCTUnwrap(Bundle(for: ChatStackTests.self).url(forResource: "itemonly.cases", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let rows = try XCTUnwrap(root["cases"] as? [[String: Any]]).compactMap { $0["filled"] as? [String: Any] }
        XCTAssertGreaterThanOrEqual(rows.count, 20)
        var out: [[String: Any]] = []
        var at = 1_700_000_000_000.0
        for t in 0..<turns {
            at += 1000
            out.append(["id": "u\(t)", "at": at, "kind": "user", "text": "Go on with step \(t)", "by": "person"])
            for (i, row) in rows.enumerated() {
                var e = row
                at += 1000
                e["id"] = "e\(t)-\(i)"
                e["at"] = at
                if var item = e["item"] as? [String: Any] {
                    item["id"] = e["id"]
                    item["at"] = at
                    e["item"] = item
                }
                out.append(e)
            }
        }
        return try JSONDecoder().decode([ChatEvent].self, from: JSONSerialization.data(withJSONObject: out))
    }

    private final class Result: @unchecked Sendable { var rows = -1 }

    func testALargeChatWorksOutOnAWorkerSizedStack() throws {
        let events = try bigChat()
        XCTAssertGreaterThan(events.count, 1500)
        let result = Result()
        let done = expectation(description: "compute on a 512 KB stack")
        let thread = Thread {
            result.rows = ChatModel.compute(events, ChatInput(me: "alice"), quotable: [:]).d.rows.count
            done.fulfill()
        }
        thread.stackSize = 512 * 1024
        thread.start()
        wait(for: [done], timeout: 120)
        XCTAssertGreaterThan(result.rows, 0)
    }
}
