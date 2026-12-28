import XCTest
@testable import Dreamshift

/// The preview's page plays while any of its frames does (PlayingFrames, #1271): each frame's script tells only its own
/// state, so a frame that stops must not end the sound of another that still plays.
final class PreviewMediaTests: XCTestCase {
    private func says(_ frame: String, _ playing: Bool) -> [String: Any] { ["frame": frame, "playing": playing] }

    func testThePagePlaysWhileAnyFramePlays() {
        var f = PlayingFrames()
        XCTAssertTrue(f.take(says("main", true)))
        XCTAssertTrue(f.any)
        XCTAssertTrue(f.take(says("embed", true)))
        XCTAssertTrue(f.take(says("main", false)))
        XCTAssertTrue(f.any, "the embedded frame still plays")
        XCTAssertTrue(f.take(says("embed", false)))
        XCTAssertFalse(f.any)
    }

    func testRepeatsAndAStopOfAFrameThatNeverPlayed() {
        var f = PlayingFrames()
        XCTAssertTrue(f.take(says("a", false)))
        XCTAssertFalse(f.any)
        XCTAssertTrue(f.take(says("a", true)))
        XCTAssertTrue(f.take(says("a", true)))
        XCTAssertTrue(f.take(says("a", false)))
        XCTAssertFalse(f.any, "one stop is enough, however often it said it plays")
    }

    func testANewPageStartsSilent() {
        var f = PlayingFrames()
        _ = f.take(says("a", true))
        _ = f.take(says("b", true))
        f.reset()
        XCTAssertFalse(f.any)
    }

    func testWebKitBooleansAndOtherShapes() {
        var f = PlayingFrames()
        // A JavaScript boolean reaches Swift as an NSNumber.
        XCTAssertTrue(f.take(["frame": "a", "playing": NSNumber(value: true)] as [String: Any]))
        XCTAssertTrue(f.any)
        f.reset()
        XCTAssertFalse(f.take(true), "the bare Bool of the first version")
        XCTAssertFalse(f.take(says("", true)))
        XCTAssertFalse(f.take(says(String(repeating: "x", count: 17), true)))
        XCTAssertFalse(f.take(["frame": "a", "playing": "yes"] as [String: Any]))
        XCTAssertFalse(f.take(["frame": "a"] as [String: Any]))
        XCTAssertFalse(f.any)
    }
}
