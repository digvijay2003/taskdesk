import XCTest
@testable import Dreamshift

/// A voice recording ends only by the person (VoiceRecorder): a card that opens, a turn that ends, the chat made again
/// or left, another task opened: the recording goes on, in the same objects, and the pill shows it while no screen does.
final class VoiceRecorderTests: XCTestCase {
    typealias Rules = VoiceRecorder.Rules

    @MainActor func testABoxKeepsItsRecordingWhenItsScreenIsMadeAgain() {
        let r = VoiceRecorder()
        let first = r.box("t1")
        first.voice.begin()
        first.voice.phase = .locked
        // The chat screen is made again (a preview beside it, back and forth): it asks for its box again.
        let again = r.box("t1")
        XCTAssertTrue(again.voice === first.voice)
        XCTAssertTrue(again.dictation === first.dictation)
        XCTAssertEqual(again.voice.phase, .locked)
        XCTAssertEqual(r.recording, "t1")
    }

    @MainActor func testLeavingTheBoxKeepsTheRecordingAndShowsThePill() {
        let r = VoiceRecorder()
        r.show("t1")
        r.box("t1").voice.begin()
        XCTAssertEqual(r.recording, "t1")
        XCTAssertNil(r.away, "its screen shows it")
        r.hide("t1") // back to the list, or another task
        XCTAssertEqual(r.recording, "t1")
        XCTAssertEqual(r.away, "t1")
        r.show("t2")
        XCTAssertEqual(r.away, "t1", "another task's screen is not this box")
        r.show("t1")
        XCTAssertNil(r.away)
    }

    @MainActor func testOnlyTheOneBoxRecords() {
        let r = VoiceRecorder()
        r.box("t1").voice.begin()
        XCTAssertTrue(r.mayStart("t1"))
        XCTAssertFalse(r.mayStart("t2"))
        XCTAssertFalse(r.mayStart(DictationJobs.newTask))
    }

    @MainActor func testOnlyAnEndByThePersonEndsIt() {
        let r = VoiceRecorder()
        r.box("t1").voice.begin()
        r.box("t2").voice.reset() // another box going idle changes nothing
        XCTAssertEqual(r.recording, "t1")
        r.cancel("t1")
        XCTAssertNil(r.recording)
        XCTAssertEqual(r.box("t1").voice.phase, .idle)
        XCTAssertTrue(r.mayStart("t2"))
    }

    @MainActor func testRules() {
        XCTAssertEqual(Rules.recording(after: "a", phase: .holding, now: nil), "a")
        XCTAssertEqual(Rules.recording(after: "a", phase: .locked, now: "a"), "a")
        XCTAssertNil(Rules.recording(after: "a", phase: .idle, now: "a"))
        XCTAssertEqual(Rules.recording(after: "b", phase: .idle, now: "a"), "a")
        XCTAssertTrue(Rules.mayStart("a", recording: nil))
        XCTAssertTrue(Rules.mayStart("a", recording: "a"))
        XCTAssertFalse(Rules.mayStart("b", recording: "a"))
        XCTAssertNil(Rules.away(recording: nil, onScreen: [:]))
        XCTAssertNil(Rules.away(recording: "a", onScreen: ["a": 1]))
        XCTAssertEqual(Rules.away(recording: "a", onScreen: ["b": 1]), "a")
        XCTAssertEqual(Rules.away(recording: "a", onScreen: ["a": 0]), "a")
    }

    @MainActor func testShowAndHideCount() {
        let r = VoiceRecorder()
        r.show("a"); r.show("a")
        r.hide("a")
        XCTAssertEqual(r.onScreen["a"], 1, "two screens of one box (a chat beside its preview): one left")
        r.hide("a"); r.hide("a")
        XCTAssertNil(r.onScreen["a"], "never below zero")
    }
}
