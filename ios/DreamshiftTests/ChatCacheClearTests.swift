import XCTest
@testable import Dreamshift

/// After a server switch or Disconnect (Store.wipe → ChatCache.clear) nothing of the server before stays on the phone:
/// a background load still under way stops, and a write that was queued before the clear never lands after it.
final class ChatCacheClearTests: XCTestCase {
    @MainActor
    func testClearEndsTheBackgroundLoadsRound() {
        let round = ChatCache.round
        XCTAssertTrue(ChatCache.current(round))
        ChatCache.clear()
        XCTAssertFalse(ChatCache.current(round), "a prefetch of the server before must not write after clear()")
    }

    @MainActor
    func testWriteBeforeClearDoesNotLandAfterIt() {
        let id = "clear-test-\(UUID().uuidString)"
        ChatCache.set(id, [ChatEvent(id: "1", at: 1, kind: "assistant", text: "old server")])
        ChatCache.clear()
        ChatCache.flush()
        XCTAssertFalse(ChatCache.onDisk(id))
        XCTAssertNil(ChatCache.get(id))
    }

    func testListWriteBeforeClearDoesNotLandAfterIt() {
        ListCache.save([], for: "old-server")
        ListCache.clear()
        ListCache.flush()
        XCTAssertNil(ListCache.load(for: "old-server"))
    }
}
