import XCTest
@testable import Dreamshift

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

    func testLegacyColorsFallBackToCorona() {
        XCTAssertEqual(BotGlyph.colorId("g:smile:green"), "")
        XCTAssertEqual(BotGlyph.colorId("g:smile:mint"), "")
        XCTAssertEqual(BotGlyph.colorId("g:smile:orange"), "orange")
        XCTAssertEqual(BotGlyph.tint(for: "g:smile").light, 0xF56E1E)
    }

    func testRimBaseMixesLightIntoFace() {
        let m = BotGlyph.mix(BotGlyph.rgb(0xFFFFFF), 0.45, BotGlyph.rgb(0x000000))
        XCTAssertEqual(m.r, 0.45, accuracy: 0.0001)
        XCTAssertEqual(m.b, 0.45, accuracy: 0.0001)
    }
}
