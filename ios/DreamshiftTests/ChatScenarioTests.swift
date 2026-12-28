import XCTest
@testable import Dreamshift

/// Phase 3 of the chat test matrix (docs/chat-canary.md, #1058): loads `scripts/chat-canary.scenarios.json`
/// directly from the test bundle and checks that every scenario in the catalog is covered and decodes cleanly
/// through the iOS chat, card, attachment, media and CardQA models.
final class ChatScenarioTests: XCTestCase {
    private struct Catalog: Decodable {
        struct Scenario: Decodable {
            let id: String
            let title: String
        }
        let scenarios: [Scenario]
    }

    static let coveredIds: Set<String> = [
        "text",
        "image-in",
        "file-in",
        "ask-single",
        "ask-multi",
        "ask-input",
        "ask-explain",
        "ask-fields",
        "ask-commands",
        "decisions-stack",
        "done-next",
        "media-out",
        "handover",
    ]

    private func decode(_ json: String) throws -> ChatEvent {
        try JSONDecoder().decode(ChatEvent.self, from: Data(json.utf8))
    }

    func testCatalogCoverageAndStructure() throws {
        let url = try XCTUnwrap(Bundle(for: ChatScenarioTests.self).url(forResource: "chat-canary.scenarios", withExtension: "json"))
        let catalog = try JSONDecoder().decode(Catalog.self, from: Data(contentsOf: url))
        XCTAssertGreaterThanOrEqual(catalog.scenarios.count, 13)
        let ids = Set(catalog.scenarios.map(\.id))
        let missing = ids.subtracting(Self.coveredIds)
        XCTAssertTrue(missing.isEmpty, "New scenario(s) in scripts/chat-canary.scenarios.json need iOS coverage: \(missing.sorted().joined(separator: ", "))")
    }

    func testScenarioEventsDecodeAndFollowCardRules() throws {
        // text + done
        let done = try decode(#"{"id":"d1","at":2,"kind":"done","summary":"text ok","links":[],"nextSteps":[]}"#)
        XCTAssertEqual(done.summary, "text ok")

        // image-in + file-in attachments
        let attached = Attachments.split("See [image #1] and file.\n\nAttached files (open them with the Read tool):\n- /tmp/canary/red.png (image #1)\n- /tmp/canary/word.txt")
        XCTAssertEqual(attached.refs, [1: "/tmp/canary/red.png"])
        XCTAssertEqual(attached.files, ["/tmp/canary/red.png", "/tmp/canary/word.txt"])

        // ask-single & ask-multi
        let askMulti = try decode(#"{"id":"am","at":3,"kind":"ask","multi":true,"question":"Canary: pick colors","options":[{"label":"Red","reply":"Red"},{"label":"Green","reply":"Green"},{"label":"Blue","reply":"Blue"}]}"#)
        XCTAssertEqual(askMulti.multi, true)
        XCTAssertEqual(askMulti.options?.count, 3)
        XCTAssertEqual(Picks.combine(["Red", "Blue"]), "I pick several of the options:\n- Red\n- Blue")

        // ask-input
        let askInput = try decode(#"{"id":"ai","at":4,"kind":"ask","question":"Canary: type the code","input":{"placeholder":"Code"},"options":[]}"#)
        XCTAssertEqual(askInput.input?.placeholder, "Code")

        // ask-explain: card_answer renders inside the card without folding it
        let askExplain = try decode(#"{"id":"ae","at":5,"kind":"ask","question":"Canary: which plan?","options":[{"label":"Plan A"},{"label":"Plan B"}],"qa":[{"id":"q1","q":"What is Plan A?","option":0,"at":6,"a":"Plan A includes EXPLAIN-OK-62."}]}"#)
        let q0 = CardQA.questions(askExplain.qa, option: 0)
        XCTAssertEqual(q0.count, 1)
        XCTAssertEqual(q0[0].a, "Plan A includes EXPLAIN-OK-62.")
        XCTAssertFalse(CardQA.hasOpen(askExplain.qa))
        let cardQUser = try decode(#"{"id":"u1","at":7,"kind":"user","by":"person","text":"What is Plan A?","cardQ":{"card":"ae","q":"q1"}}"#)
        XCTAssertEqual(CardFold.sentAfter([askExplain, cardQUser], card: "ae"), 0)

        // ask-fields: form fields decode and format as "label: value" lines
        let askFields = try decode(#"{"id":"af","at":7.1,"kind":"ask","question":"Canary: fill the form","fields":[{"label":"Workspace","placeholder":"Name"},{"label":"Code","placeholder":"1234","kind":"code"}],"options":[]}"#)
        XCTAssertEqual(askFields.fields?.count, 2)
        XCTAssertEqual(askFields.fields?[1].kind, "code")
        XCTAssertEqual(CardParts.fieldsReply(["Workspace", "Code"], ["ACME-71", "PIN-4092"]), "Workspace: ACME-71\nCode: PIN-4092")

        // ask-commands: command row decodes cleanly
        let askCmd = try decode(#"{"id":"ac","at":7.2,"kind":"ask","question":"Canary: run the check","options":[],"commands":[{"label":"Echo canary","command":"echo CMD-OK-8412"}]}"#)
        XCTAssertEqual(askCmd.commands?.count, 1)
        XCTAssertEqual(askCmd.commands?.first?.command, "echo CMD-OK-8412")

        // decisions-stack: stack decodes and is recognized as open with 2 waiting cards
        let stackEv = try decode(#"{"id":"st1","at":7.3,"kind":"stack","title":"Canary stack","cards":[{"id":"pr-1","rev":1,"state":"open","question":"Merge PR #1?","explain":"Small docs fix.","options":[{"label":"Merge","reply":"MERGE-PR-1"},{"label":"Hold","reply":"HOLD-PR-1"}]},{"id":"pr-2","rev":1,"state":"open","question":"Merge PR #2?","options":[{"label":"Merge","reply":"MERGE-PR-2"},{"label":"Hold","reply":"HOLD-PR-2"}]}]}"#)
        XCTAssertEqual(Stacks.openStack([stackEv])?.id, "st1")
        XCTAssertEqual(Stacks.counts(stackEv.cards ?? []).waiting, 2)

        // done-next
        let doneNext = try decode(#"{"id":"dn","at":8,"kind":"done","summary":"next step test","nextSteps":[{"label":"Send the code","kind":"here","reply":"NEXT-STEP-5521"}]}"#)
        XCTAssertEqual(doneNext.nextSteps?.first?.reply, "NEXT-STEP-5521")

        // media-out
        let mediaDone = try decode(#"{"id":"dm","at":9,"kind":"done","summary":"media ok","media":["/tmp/canary/canary.png"]}"#)
        XCTAssertEqual(mediaDone.mediaPaths, ["/tmp/canary/canary.png"])

        // handover
        let handoverMsg = try decode(#"{"id":"hm","at":10,"kind":"user","by":"system","text":"Switched model","mode":"continue","handover":true}"#)
        XCTAssertTrue(DockRules.movesOn(handoverMsg))
    }
}
