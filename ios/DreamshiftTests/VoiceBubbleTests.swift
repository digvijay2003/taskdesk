import XCTest
@testable import Dreamshift

/// A voice bubble's line and its button (Cancel while it transcribes, Transcribe again once it failed, was cancelled or
/// heard nothing): every case of web/voicebubble.cases.json, the same cases web/voice.test.ts and Android's
/// VoiceRulesTest run (#1254).
final class VoiceBubbleTests: XCTestCase {
    struct Cases: Decodable {
        var bubble: [Bubble]
        struct Bubble: Decodable {
            var name: String
            var voice: Voice
            var note: String
            var action: String?
        }
        struct Voice: Decodable { var id: String; var state: String; var error: String? }
    }

    func testBubbleCases() throws {
        let url = try XCTUnwrap(Bundle(for: VoiceBubbleTests.self).url(forResource: "voicebubble.cases", withExtension: "json"))
        let list = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).bubble
        XCTAssertGreaterThanOrEqual(list.count, 8)
        for c in list {
            let look = VoiceBubble.look(ChatEvent.VoiceInfo(id: c.voice.id, seconds: 3, state: c.voice.state, error: c.voice.error))
            XCTAssertEqual(look.note.rawValue, c.note, c.name)
            XCTAssertEqual(look.action?.rawValue, c.action, c.name)
        }
    }
}
