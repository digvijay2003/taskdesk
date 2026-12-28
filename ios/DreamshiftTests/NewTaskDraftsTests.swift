import XCTest
@testable import Dreamshift

/// New tasks that did not start wait in a list (NewTaskDrafts.swift, like web/newdraft.test.ts): a second failure never
/// replaces the first, and each empty New task takes one back, the project's own first.
final class NewTaskDraftsTests: XCTestCase {
    func testFailedStartsWaitAndComeBackOneByOne() {
        var list = [WaitingDraft(text: "Check the totals", id: "a1", projectId: "reports", error: "Offline"),
                    WaitingDraft(text: "Write the release notes", id: "b2", projectId: nil, error: "Offline")]
        XCTAssertEqual(WaitingDraft.take(&list, project: "docs"), nil)
        XCTAssertEqual(WaitingDraft.take(&list, project: nil)?.id, "a1")
        XCTAssertEqual(list.map(\.id), ["b2"])
        XCTAssertEqual(WaitingDraft.take(&list, project: nil)?.text, "Write the release notes")
        XCTAssertTrue(list.isEmpty)
    }

    /// New task closed without Start puts the draft it took back (#3123): the same text keeps its id, changed text
    /// gets a new one, a cleared box drops it.
    func testCancelledNewTaskPutsTheDraftBack() {
        let w = WaitingDraft(text: "Check the totals", id: "a1", projectId: "reports", error: "Offline")
        XCTAssertEqual(w.back(text: "Check the totals\n", newId: "n1"), w)
        XCTAssertEqual(w.back(text: "Check the totals twice", newId: "n1"),
                       WaitingDraft(text: "Check the totals twice", id: "n1", projectId: "reports", error: "Offline"))
        XCTAssertNil(w.back(text: "  ", newId: "n1"))
    }

    /// Undo of a new chat gives its words and files back (Store.undoNewChat keeps the message as it was sent): New
    /// task puts the files back into its attachments, and closing it without Start keeps them with the words.
    @MainActor func testUndoneNewChatGivesItsFilesBackAndKeepsThemOnClose() throws {
        let sent = "Plan the trip\n\n\(Attachments.marker)\n- /u/map.png (image #1)\n- /u/notes.txt"
        let w = WaitingDraft(text: sent, id: "a1", projectId: nil)
        let files = AttachmentDraft()
        XCTAssertEqual(w.open(into: files, api: nil), "Plan the trip")
        XCTAssertEqual(files.ready.compactMap(\.path), ["/u/map.png", "/u/notes.txt"])
        let again = try XCTUnwrap(w.back(words: "Plan the trip", files: files, newId: "n1"))
        let next = AttachmentDraft()
        XCTAssertEqual(again.open(into: next, api: nil), "Plan the trip")
        XCTAssertEqual(next.ready.compactMap(\.path), ["/u/map.png", "/u/notes.txt"])
    }
}
