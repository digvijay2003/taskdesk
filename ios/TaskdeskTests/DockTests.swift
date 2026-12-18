import XCTest
@testable import Taskdesk

/// The open done card (web/dock.ts `movesOn`): a voice message in which nothing was said moves nothing on, while a
/// voice message on its way does. The same rule as web/dock.test.ts and Android's DockTest.
final class DockTests: XCTestCase {
    private func event(_ json: String) throws -> ChatEvent {
        try JSONDecoder().decode(ChatEvent.self, from: Data(json.utf8))
    }

    func testEmptyVoiceMovesNothingOn() throws {
        let empty = try event(#"{"id":"v","at":2,"kind":"user","text":"","by":"person","mode":"continue","voice":{"id":"w","seconds":1,"state":"empty"}}"#)
        XCTAssertFalse(DockRules.movesOn(empty))
        // A voice message on its way moves the work on, as for a question card.
        let pending = try event(#"{"id":"p","at":2,"kind":"user","text":"","by":"person","mode":"continue","voice":{"id":"w","seconds":1,"state":"pending"}}"#)
        XCTAssertTrue(DockRules.movesOn(pending))
        // A plain message moves on; a question only, an Explain and the agent's message do not; Dreamshift's merge note does.
        XCTAssertTrue(DockRules.movesOn(try event(#"{"id":"m","at":2,"kind":"user","text":"more","by":"person","mode":"continue"}"#)))
        XCTAssertFalse(DockRules.movesOn(try event(#"{"id":"q","at":2,"kind":"user","text":"why?","by":"person","mode":"wait"}"#)))
        XCTAssertFalse(DockRules.movesOn(try event(#"{"id":"e","at":2,"kind":"user","text":"Explain","by":"person","mode":"continue","explain":true}"#)))
        XCTAssertFalse(DockRules.movesOn(try event(#"{"id":"s","at":2,"kind":"user","text":"note","by":"system","mode":"continue"}"#)))
        XCTAssertTrue(DockRules.movesOn(try event(#"{"id":"h","at":2,"kind":"user","text":"merged","by":"system","mode":"continue","handover":true}"#)))
    }
}
