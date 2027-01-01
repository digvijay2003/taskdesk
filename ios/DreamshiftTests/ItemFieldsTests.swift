import XCTest
@testable import Dreamshift

/// The chat rows read from the item: every case of shared/items/itemonly.cases.json (written by
/// server/phoneitems.test.ts; the same cases as Android's ItemFieldsTest). Each case is one row in the shapes of the
/// events page: `old` (a server, or a request, without `item=`), `wire` (`item=2`: each field once, in the item) and,
/// where it differs, `wire1` (`item=1`, of the builds before: a few small values on the event too). Filled from its
/// item (ItemFields.swift), each shape reads as `filled`, so the views draw the same row.
final class ItemFieldsTests: XCTestCase {
    private struct Case: Decodable { var name: String; var old: ChatEvent; var wire: ChatEvent; var wire1: ChatEvent?; var filled: ChatEvent }
    private struct Cases: Decodable { var cases: [Case] }

    private func cases() throws -> [Case] {
        let url = try XCTUnwrap(Bundle(for: ItemFieldsTests.self).url(forResource: "itemonly.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
    }

    /// The fields the views read: all but the item and a step list's input (loaded on demand now).
    private func shown(_ e: ChatEvent) -> ChatEvent {
        var x = e
        x.item = nil
        x.args = nil
        return x
    }

    func testBothShapesReadAsTheSameRow() throws {
        let all = try cases()
        XCTAssertGreaterThanOrEqual(all.count, 20)
        for c in all {
            XCTAssertNotNil(c.wire.item, c.name)
            XCTAssertEqual(shown(c.wire.filledFromItem()), shown(c.filled), "\(c.name): item-only")
            XCTAssertEqual(shown(c.old.filledFromItem()), shown(c.filled), "\(c.name): older shape")
            if let w1 = c.wire1 { XCTAssertEqual(shown(w1.filledFromItem()), shown(c.filled), "\(c.name): item=1") }
        }
        XCTAssertGreaterThanOrEqual(all.filter { $0.wire1 != nil }.count, 3, "item=1 differs for an agent text, a status line and a compaction")
    }

    func testAToolStepGoesAsItsItem() throws {
        let all = Dictionary(uniqueKeysWithValues: try cases().map { ($0.name, $0) })
        let bash = try XCTUnwrap(all["a shell command with its output and exit code"])
        XCTAssertNil(bash.wire.label)
        XCTAssertNil(bash.wire.cmd)
        let e = bash.wire.filledFromItem()
        XCTAssertEqual(e.cmd, "pnpm test")
        XCTAssertEqual(e.labelKey, "Ran a command")
        XCTAssertEqual(ToolSteps.exitCode(e), 1)
        XCTAssertTrue((e.result ?? "").hasPrefix("Exit code 1"))
        let edit = try XCTUnwrap(all["an edit with its lines"]).wire.filledFromItem()
        XCTAssertEqual([edit.added, edit.removed], [2, 1])
        // `item=2`: a status line's tone and a compaction's sizes come from the item.
        let status = try XCTUnwrap(all["a status line"])
        XCTAssertNil(status.wire.tone)
        XCTAssertEqual(status.wire.filledFromItem().tone, "warn")
        let compact = try XCTUnwrap(all["a compaction"]).wire.filledFromItem()
        XCTAssertEqual([compact.trigger, compact.before.map(String.init), compact.after.map(String.init)], ["auto", "367885", "38445"])
        let user = try XCTUnwrap(all["a message of the person"])
        XCTAssertNil(user.wire.text)
        XCTAssertEqual(user.wire.filledFromItem().text, "Please fix the login")
    }

    func testAnEventWithoutItemStaysAsItIs() throws {
        let e = try JSONDecoder().decode(ChatEvent.self, from: Data(#"{"id":"f","at":1,"kind":"fold","foldId":"a","count":3}"#.utf8))
        XCTAssertEqual(e.filledFromItem(), e)
    }
}
