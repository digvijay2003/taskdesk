import XCTest
@testable import Dreamshift

/// The toast's Undo that cannot run says why (Store.undoable, Android's StoreUndoTest): with no server, a pin's Undo
/// says "Not connected.", never that the chat is gone (after a sign-out the list is empty too).
final class StoreUndoTests: XCTestCase {
    @MainActor
    func testPinUndoWithNoServerSaysNotConnected() async throws {
        let store = Store()
        store.pairing = nil
        store.undoable(tr("Pinned"), gone: tr("The chat is gone already.")) { try await store.pinBack("t1", true) }
        let undo = try XCTUnwrap(store.flash?.undo)
        undo()
        let cant = tr("Can't undo: {what}. {why}", ["what": tr("Pinned"), "why": tr("Not connected.")])
        for _ in 0..<300 where store.flash?.text != cant { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(store.flash?.text, cant)
    }

    /// Undo of a reminder moved or removed puts the one before back, with its follow-up, and starts no turn; with none
    /// before, the new one goes.
    @MainActor
    func testUndoOfAReminderPutsTheOneBeforeBack() {
        let now = TaskItem(id: "t1", title: "Plan the trip", cwd: "/", status: "input", busy: false, pending: "done", updatedAt: 1)
        XCTAssertEqual(Store.reminderBack(now, now: now).action, "unremind")
        var before = now
        before.remindAt = Date().timeIntervalSince1970 * 1000 + 3_600_000
        before.remindThen = TaskItem.RemindThen(reply: "Check the ticket")
        let back = Store.reminderBack(before, now: now)
        XCTAssertEqual(back.action, "restore")
        XCTAssertEqual(back.body["remindAt"] as? Double, before.remindAt)
        XCTAssertEqual((back.body["remindThen"] as? [String: Any])?["reply"] as? String, "Check the ticket")
        XCTAssertEqual(back.body["pending"] as? String, "done")
        XCTAssertEqual(back.body["resume"] as? Bool, false)
    }
}
