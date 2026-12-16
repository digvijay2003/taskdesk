import XCTest
@testable import Taskdesk

/// Bot faces, as web/BotFace.tsx: every glyph the server hands out draws an icon, never the raw "g:…" text.
final class BotGlyphTests: XCTestCase {
    func testInboxManagerFace() {
        XCTAssertEqual(BotGlyph.parse("g:inbox:blue")?.glyph, "inbox")
        XCTAssertEqual(BotGlyph.parse("g:inbox:blue")?.color, "blue")
    }

    func testUnknownGlyphStillDraws() {
        XCTAssertEqual(BotGlyph.parse("g:rocket:red")?.glyph, "star")
        XCTAssertEqual(BotGlyph.text("g:rocket:red"), "")
        XCTAssertEqual(BotGlyph.title("g:rocket:red", "Ops"), "Ops")
    }

    func testEmojiStaysText() {
        XCTAssertNil(BotGlyph.parse("🤖"))
        XCTAssertEqual(BotGlyph.title("🤖", "Ops"), "🤖 Ops")
    }
}
