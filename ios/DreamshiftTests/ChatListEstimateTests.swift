import XCTest
@testable import Dreamshift

/// Estimates for unseen chat rows: monotonic in text length, uses known image aspects and keeps compact estimates
/// for tools, folded turns, folded cards and notes.
final class ChatListEstimateTests: XCTestCase {
    func testTextEstimateGrowsWithLengthAndShrinksWithWidth() {
        let short = ChatRow.event(ChatEvent(id: "1", at: 1, kind: "assistant", text: "Hi"))
        let medium = ChatRow.event(ChatEvent(id: "2", at: 2, kind: "assistant", text: String(repeating: "word ", count: 40)))
        let long = ChatRow.event(ChatEvent(id: "3", at: 3, kind: "assistant", text: String(repeating: "word ", count: 200)))

        let hShort = ChatListEstimate.height(for: short, itemWidth: 358)
        let hMedium = ChatListEstimate.height(for: medium, itemWidth: 358)
        let hLong = ChatListEstimate.height(for: long, itemWidth: 358)
        XCTAssertLessThan(hShort, hMedium)
        XCTAssertLessThan(hMedium, hLong)

        // Wider iPad column wraps into fewer lines.
        let hLongWide = ChatListEstimate.height(for: long, itemWidth: 788)
        XCTAssertLessThan(hLongWide, hLong)
    }

    func testMediaRowsAddKnownAspectOrDefaultHeight() {
        var ev = ChatEvent(id: "m1", at: 1, kind: "assistant", text: "Look:")
        ev.media = ["/media/photo.png"]
        let row = ChatRow.event(ev)

        let base = ChatListEstimate.height(for: .event(ChatEvent(id: "m0", at: 1, kind: "assistant", text: "Look:")), itemWidth: 360)
        let fallback = ChatListEstimate.height(for: row, itemWidth: 360) { _ in nil }
        XCTAssertEqual(fallback - base, ChatListEstimate.defaultMediaHeight)

        // 2:1 landscape image at width 360 -> 180 pt.
        let wide = ChatListEstimate.height(for: row, itemWidth: 360) { _ in 2.0 }
        XCTAssertEqual(wide - base, 180, accuracy: 0.5)

        // Very tall image clamped to maxMediaHeight.
        let tall = ChatListEstimate.height(for: row, itemWidth: 360) { _ in 0.1 }
        XCTAssertEqual(tall - base, ChatListEstimate.maxMediaHeight)
    }

    func testFixedKindsMatchDesignConstants() {
        let tool = ChatEvent(id: "t1", at: 1, kind: "tool")
        XCTAssertEqual(ChatListEstimate.height(for: .tools([tool]), itemWidth: 358), ChatListEstimate.toolsHeight)
        XCTAssertEqual(ChatListEstimate.height(for: .turn(id: "turn-1", rows: [], ms: 1000, stopped: false), itemWidth: 358), ChatListEstimate.toolsHeight)
        XCTAssertEqual(ChatListEstimate.height(for: .event(ChatEvent(id: "k1", at: 1, kind: "ask", question: "Pick?")), itemWidth: 358), ChatListEstimate.foldedCardHeight)
        XCTAssertEqual(ChatListEstimate.height(for: .event(ChatEvent(id: "n1", at: 1, kind: "note", text: "Saved")), itemWidth: 358), ChatListEstimate.noteHeight)
    }
}
