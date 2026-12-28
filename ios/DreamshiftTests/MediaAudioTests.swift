import AVFoundation
import XCTest
@testable import Dreamshift

/// The shared audio session's claims (MediaAudio.Claims): videos play on silent, a voice note is never cut off,
/// dictation keeps its session, and the last one to stop gives the sound back to other apps (#1271).
final class MediaAudioTests: XCTestCase {
    typealias Claims = MediaAudio.Claims
    let a = MediaAudio.Owner.video(UUID())
    let b = MediaAudio.Owner.video(UUID())

    func testAVideoSetsPlaybackAndGivesTheSessionBack() {
        var c = Claims()
        XCTAssertEqual(c.begin(a), [.playback(.moviePlayback), .activate])
        XCTAssertEqual(c.begin(a), [], "a second play of the same video changes nothing")
        XCTAssertEqual(c.end(a), [.deactivate])
        XCTAssertEqual(c.end(a), [], "ending twice does not deactivate twice")
    }

    func testTwoVideosDeactivateOnlyAfterTheLast() {
        var c = Claims()
        _ = c.begin(a)
        XCTAssertEqual(c.begin(b), [])
        XCTAssertEqual(c.end(a), [])
        XCTAssertEqual(c.end(b), [.deactivate])
    }

    func testAVideoDuringAVoiceNoteLeavesItsSessionAlone() {
        var c = Claims()
        XCTAssertEqual(c.begin(.voiceNote), [.playback(.spokenAudio), .activate])
        XCTAssertEqual(c.begin(a), [], "no category or mode change while the voice note plays")
        XCTAssertEqual(c.end(a), [], "the video's end does not cut the voice note off")
        XCTAssertEqual(c.end(.voiceNote), [.deactivate])
    }

    func testAVoiceNoteDuringAVideoKeepsTheVideosSound() {
        var c = Claims()
        _ = c.begin(a)
        XCTAssertEqual(c.begin(.voiceNote), [])
        XCTAssertEqual(c.end(.voiceNote), [])
        XCTAssertEqual(c.end(a), [.deactivate])
    }

    func testDictationOwnsTheSessionWhileItRecords() {
        var c = Claims()
        XCTAssertEqual(c.begin(.dictation), [], "Dictation sets .playAndRecord itself")
        XCTAssertEqual(c.begin(a), [], "a video does not switch a recording's category")
        XCTAssertEqual(c.end(.dictation), [], "the video still plays")
        XCTAssertEqual(c.end(a), [.deactivate])
    }

    func testDictationAloneDeactivatesWhenItEnds() {
        var c = Claims()
        _ = c.begin(.dictation)
        XCTAssertEqual(c.end(.dictation), [.deactivate])
        XCTAssertEqual(c.end(.dictation), [])
    }

    func testAVideoAfterDictationSetsPlaybackAgain() {
        var c = Claims()
        _ = c.begin(.dictation)
        _ = c.end(.dictation)
        XCTAssertEqual(c.begin(a), [.playback(.moviePlayback), .activate])
    }
}
