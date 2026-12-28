import Combine
import XCTest
@testable import Dreamshift

/// The reply box's text (DraftBox in TaskDetailView.swift, .claude/rules/mobile-smooth.md): a typed key builds the reply
/// box again only when what it shows besides the field changes; a change from elsewhere always does, so the field shows it.
@MainActor final class DraftBoxTests: XCTestCase {
    private let id = "draftbox-test"

    override func tearDown() {
        Drafts.set(id, "")
        super.tearDown()
    }

    func testTypedKeysPublishOnlyWhatTheBoxShows() {
        Drafts.set(id, "")
        let box = DraftBox(taskId: id)
        var fired = 0
        let sub = box.objectWillChange.sink { _ in fired += 1 }
        defer { sub.cancel() }

        box.typed("H")
        box.typed("He")
        box.typed("Hel")
        XCTAssertEqual(fired, 1, "only empty → not empty")
        XCTAssertEqual(box.text, "Hel")
        XCTAssertEqual(box.look.rev, 0)

        box.text = "Hello"
        XCTAssertEqual(box.look.rev, 1, "a change from elsewhere bumps rev")
        XCTAssertEqual(fired, 2)
        box.text = "Hello"
        XCTAssertEqual(fired, 2, "the same text changes nothing")

        box.typed("/he")
        XCTAssertEqual(box.look.command, "/he")
        box.typed("/he x")
        XCTAssertEqual(box.look.command, "")
        box.typed("  ")
        XCTAssertNil(box.look.command)
        XCTAssertTrue(box.look.blank)
        XCTAssertFalse(box.look.empty)
    }

    func testSavedAfterAPauseAndWhenTheChatLeaves() async throws {
        Drafts.set(id, "")
        let box = DraftBox(taskId: id)
        box.typed("Draft")
        XCTAssertEqual(Drafts.get(id), "", "not on every key")
        try await Task.sleep(for: .milliseconds(700))
        XCTAssertEqual(Drafts.get(id), "Draft")

        box.typed("Draft two")
        box.live = false
        XCTAssertEqual(Drafts.get(id), "Draft two", "saved at once when the chat leaves")
        box.typed("Not saved")
        try await Task.sleep(for: .milliseconds(700))
        XCTAssertEqual(Drafts.get(id), "Draft two", "an old box never overwrites a newer copy's draft")
    }
}
