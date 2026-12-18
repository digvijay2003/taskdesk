import XCTest

/// Phase 3 of the chat test matrix (docs/chat-canary.md, #1058): drives the real iOS app in the simulator against a
/// real local Taskdesk server (`scripts/ios-shots.sh`, `TEST_RUNNER_PAIR`, `TEST_RUNNER_API`, `TEST_RUNNER_TOKEN`)
/// through every scenario in `scripts/chat-canary.scenarios.json` with real taps, verifies the server recorded every
/// interaction, and attaches a screenshot of every card type.
final class ChatScenarioUITests: XCTestCase {
    private struct Catalog: Decodable {
        struct Scenario: Decodable {
            let id: String
            let title: String
        }
        let scenarios: [Scenario]
    }

    private static let coveredIds: Set<String> = [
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

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private func harness() throws -> (pair: String, api: String, token: String) {
        let env = ProcessInfo.processInfo.environment
        guard let pair = env["PAIR"], !pair.isEmpty,
              let api = env["API"], !api.isEmpty,
              let token = env["TOKEN"], !token.isEmpty else {
            throw XCTSkip("Requires TEST_RUNNER_PAIR, TEST_RUNNER_API, TEST_RUNNER_TOKEN (run via scripts/ios-shots.sh).")
        }
        return (pair, api, token)
    }

    private func launch(task id: String, pair: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-demoPair", pair, "-demoOpen", id]
        app.launch()
        return app
    }

    private func attach(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func fetchEvents(api: String, token: String, taskId: String) throws -> [[String: Any]] {
        let url = try XCTUnwrap(URL(string: "\(api)/api/tasks/\(taskId)/events"))
        var req = URLRequest(url: url)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let sem = DispatchSemaphore(value: 0)
        var outData: Data?
        var outErr: Error?
        URLSession.shared.dataTask(with: req) { data, _, err in
            outData = data
            outErr = err
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 15)
        if let err = outErr { throw err }
        let data = try XCTUnwrap(outData)
        return (try JSONSerialization.jsonObject(with: data) as? [[String: Any]]) ?? []
    }

    private func waitForServerEvent(api: String, token: String, taskId: String, timeout: TimeInterval = 15, match: ([[String: Any]]) -> Bool) throws {
        let deadline = Date().addingTimeInterval(timeout)
        var last: [[String: Any]] = []
        while Date() < deadline {
            last = (try? fetchEvents(api: api, token: token, taskId: taskId)) ?? []
            if match(last) { return }
            Thread.sleep(forTimeInterval: 0.4)
        }
        XCTFail("Expected server state for \(taskId) not reached within \(Int(timeout))s. Last events: \(last.count)")
    }

    private func findText(_ app: XCUIApplication, containing needle: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", needle)).firstMatch
    }

    private func findButton(_ app: XCUIApplication, containing needle: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label CONTAINS %@", needle)).firstMatch
    }

    /// Waits for the initial server refresh to settle (globe icon appears, developer model strip hides, offline clears)
    /// so SwiftUI layout does not shift mid-tap.
    private func waitUntilSettled(_ app: XCUIApplication) {
        _ = app.buttons["Server browser"].waitForExistence(timeout: 15)
        Thread.sleep(forTimeInterval: 0.5)
    }

    /// Taps a text field, dismisses the simulator's first-run keyboard banner if shown, and types text.
    private func typeInto(_ field: XCUIElement, in app: XCUIApplication, text: String) {
        field.tap()
        let cont = app.buttons["Continue"]
        if cont.waitForExistence(timeout: 2) {
            cont.tap()
            Thread.sleep(forTimeInterval: 0.3)
            field.tap()
        }
        field.typeText(text)
    }

    /// Every scenario in `scripts/chat-canary.scenarios.json` must be covered here.
    func testCatalogCoverage() throws {
        let url = try XCTUnwrap(Bundle(for: ChatScenarioUITests.self).url(forResource: "chat-canary.scenarios", withExtension: "json"))
        let catalog = try JSONDecoder().decode(Catalog.self, from: Data(contentsOf: url))
        let ids = Set(catalog.scenarios.map(\.id))
        let missing = ids.subtracting(Self.coveredIds)
        XCTAssertTrue(missing.isEmpty, "New scenario(s) in scripts/chat-canary.scenarios.json need iOS UI coverage: \(missing.sorted().joined(separator: ", "))")
    }

    /// Scenarios: text, image-in, file-in, handover (rendering Markdown, code, attachments, model switch, done cards).
    func testTextAttachmentsAndHandoverRender() throws {
        let h = try harness()

        // 1. text
        let textApp = launch(task: "canary-text", pair: h.pair)
        XCTAssertTrue(findText(textApp, containing: "CANARY-TEXT-41").waitForExistence(timeout: 20), "text scenario assistant text rendered")
        XCTAssertTrue(findText(textApp, containing: "text ok").waitForExistence(timeout: 10), "text scenario done card rendered")
        attach(textApp, "scenario-text")
        textApp.terminate()

        // 2. image-in + file-in
        let attachApp = launch(task: "canary-attachments", pair: h.pair)
        XCTAssertTrue(findText(attachApp, containing: "ZEBRA-4417").waitForExistence(timeout: 20), "file-in summary rendered")
        XCTAssertTrue(findText(attachApp, containing: "word.txt").waitForExistence(timeout: 10), "attached file chip rendered")
        attach(attachApp, "scenario-attachments")
        attachApp.terminate()

        // 3. handover
        let handoverApp = launch(task: "canary-handover", pair: h.pair)
        XCTAssertTrue(findText(handoverApp, containing: "ORCA-5150").waitForExistence(timeout: 20), "handover code word rendered")
        attach(handoverApp, "scenario-handover")
        handoverApp.terminate()
    }

    /// Scenario: ask-single — tap option "Pear" and verify server receives reply & marks card answered.
    func testAskSingleOptionTap() throws {
        let h = try harness()
        let app = launch(task: "canary-ask-single", pair: h.pair)
        let pear = findButton(app, containing: "Pear")
        XCTAssertTrue(pear.waitForExistence(timeout: 20), "ask-single option Pear visible")
        waitUntilSettled(app)
        attach(app, "scenario-ask-single")
        pear.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-single") { events in
            let answered = events.contains { ($0["id"] as? String) == "cs2" && ($0["answered"] as? Bool) == true }
            let replied = events.contains { ($0["kind"] as? String) == "user" && (($0["text"] as? String) ?? "").contains("Pear") }
            return answered && replied
        }
        app.terminate()
    }

    /// Scenario: ask-multi — tick "Red" and "Blue", tap "Send 2", verify combined reply on server.
    func testAskMultiSelectionAndSend() throws {
        let h = try harness()
        let app = launch(task: "canary-ask-multi", pair: h.pair)
        let red = findButton(app, containing: "Red")
        let blue = findButton(app, containing: "Blue")
        XCTAssertTrue(red.waitForExistence(timeout: 20), "ask-multi Red visible")
        XCTAssertTrue(blue.waitForExistence(timeout: 10), "ask-multi Blue visible")
        waitUntilSettled(app)
        red.tap()
        blue.tap()
        let send = findButton(app, containing: "Send 2")
        XCTAssertTrue(send.waitForExistence(timeout: 10), "ask-multi Send 2 button visible")
        attach(app, "scenario-ask-multi")
        send.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-multi") { events in
            let answered = events.contains { ($0["id"] as? String) == "cm2" && ($0["answered"] as? Bool) == true }
            let replied = events.contains { e in
                guard (e["kind"] as? String) == "user", let t = e["text"] as? String else { return false }
                return t.contains("Red") && t.contains("Blue")
            }
            return answered && replied
        }
        app.terminate()
    }

    /// Scenario: ask-input — type "TYPED-9931" in reply box, tap Send, verify server receives answer.
    func testAskInputTypedAnswer() throws {
        let h = try harness()
        let app = launch(task: "canary-ask-input", pair: h.pair)
        XCTAssertTrue(findText(app, containing: "Canary: type the code").waitForExistence(timeout: 20), "ask-input card visible")
        waitUntilSettled(app)
        attach(app, "scenario-ask-input")
        let box = app.textFields["composer-input"]
        XCTAssertTrue(box.waitForExistence(timeout: 10), "reply box visible")
        XCTAssertEqual(box.placeholderValue, "Code", "ask-input custom placeholder shown")
        typeInto(box, in: app, text: "TYPED-9931")
        let send = app.buttons["composer-send"]
        XCTAssertTrue(send.waitForExistence(timeout: 10), "Send button visible")
        send.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-input") { events in
            let answered = events.contains { ($0["id"] as? String) == "ci2" && ($0["answered"] as? Bool) == true }
            let replied = events.contains { ($0["kind"] as? String) == "user" && (($0["text"] as? String) ?? "").contains("TYPED-9931") }
            return answered && replied
        }
        app.terminate()
    }

    /// Scenario: ask-explain — verify card_answer renders inside open card, tap "?" to open AskField and send a question,
    /// confirm card stays open, then pick "Plan A".
    func testAskExplainCardAnswerAndPick() throws {
        let h = try harness()
        let app = launch(task: "canary-ask-explain", pair: h.pair)
        XCTAssertTrue(findText(app, containing: "EXPLAIN-OK-62").waitForExistence(timeout: 20), "card_answer rendered inside open ask card")
        waitUntilSettled(app)
        attach(app, "scenario-ask-explain")

        // Tap "?" on the first option, send a question via AskField, verify the card stays open
        let askBtn = app.buttons["Ask about this option"].firstMatch
        XCTAssertTrue(askBtn.waitForExistence(timeout: 10), "explain ? button visible")
        askBtn.tap()
        let field = app.textFields["ask-field-input"]
        XCTAssertTrue(field.waitForExistence(timeout: 10), "AskField text field opened")
        typeInto(field, in: app, text: "More details?")
        let sendField = app.buttons["ask-field-send"]
        XCTAssertTrue(sendField.waitForExistence(timeout: 10), "AskField Send button visible")
        sendField.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-explain") { events in
            let hasCardQ = events.contains { ($0["kind"] as? String) == "user" && $0["cardQ"] != nil }
            let stillOpen = events.contains { ($0["id"] as? String) == "ce2" && ($0["answered"] as? Bool) != true }
            return hasCardQ && stillOpen
        }

        // Card is still open: pick Plan A
        Thread.sleep(forTimeInterval: 0.5)
        let planA = findButton(app, containing: "Plan A")
        XCTAssertTrue(planA.waitForExistence(timeout: 10), "Plan A still hittable after explain")
        planA.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-explain") { events in
            let answered = events.contains { ($0["id"] as? String) == "ce2" && ($0["answered"] as? Bool) == true }
            let replied = events.contains { ($0["kind"] as? String) == "user" && $0["cardQ"] == nil && (($0["text"] as? String) ?? "").contains("Plan A") }
            return answered && replied
        }
        app.terminate()
    }

    /// Scenario: ask-fields — fill both form fields ("ACME-71", "PIN-4092"), tap Send, verify server receives formatted reply.
    func testAskFieldsFillAndSend() throws {
        let h = try harness()
        let app = launch(task: "canary-ask-fields", pair: h.pair)
        XCTAssertTrue(findText(app, containing: "Canary: fill the form").waitForExistence(timeout: 20), "ask-fields card visible")
        waitUntilSettled(app)
        let f0 = app.textFields["card-field-0"]
        let f1 = app.textFields["card-field-1"]
        XCTAssertTrue(f0.waitForExistence(timeout: 10), "Workspace form field visible")
        XCTAssertTrue(f1.waitForExistence(timeout: 10), "Code form field visible")
        typeInto(f0, in: app, text: "ACME-71")
        typeInto(f1, in: app, text: "PIN-4092")
        attach(app, "scenario-ask-fields")
        let send = app.buttons["card-fields-send"]
        XCTAssertTrue(send.waitForExistence(timeout: 10), "CardForm Send button visible")
        send.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-fields") { events in
            let answered = events.contains { ($0["id"] as? String) == "cf2" && ($0["answered"] as? Bool) == true }
            let replied = events.contains { e in
                guard (e["kind"] as? String) == "user", let t = e["text"] as? String else { return false }
                return t.contains("ACME-71") && t.contains("PIN-4092")
            }
            return answered && replied
        }
        app.terminate()
    }

    /// Scenario: ask-commands — tap Run on card command, verify server executes it (exit 0, output CMD-OK-8412) and answers card.
    func testAskCommandRun() throws {
        let h = try harness()
        let app = launch(task: "canary-ask-commands", pair: h.pair)
        XCTAssertTrue(findText(app, containing: "Echo canary").waitForExistence(timeout: 20), "ask-commands card visible")
        waitUntilSettled(app)
        attach(app, "scenario-ask-commands")
        let runBtn = app.buttons["card-cmd-run-0"]
        XCTAssertTrue(runBtn.waitForExistence(timeout: 10), "card command Run button visible")
        runBtn.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-commands", timeout: 25) { events in
            let ran = events.contains { e in
                guard (e["kind"] as? String) == "command",
                      (e["askId"] as? String) == "cc2",
                      (e["exitCode"] as? Int) == 0,
                      let out = e["output"] as? String else { return false }
                return out.contains("CMD-OK-8412")
            }
            let answered = events.contains { ($0["id"] as? String) == "cc2" && ($0["answered"] as? Bool) == true }
            return ran && answered
        }
        app.terminate()
    }

    /// Scenario: decisions-stack — toggle plain words, decide both cards ("Merge" then "Hold"), flush with "Send now",
    /// and verify both decisions are recorded and sent on the server.
    func testDecisionStackPickAndFlush() throws {
        let h = try harness()
        let app = launch(task: "canary-decisions-stack", pair: h.pair)
        XCTAssertTrue(findText(app, containing: "Merge PR #1?").waitForExistence(timeout: 20), "decision stack card 1 visible")
        waitUntilSettled(app)
        attach(app, "scenario-decisions-stack")

        let plainBtn = findButton(app, containing: "Plain words")
        XCTAssertTrue(plainBtn.waitForExistence(timeout: 10), "Plain words button visible")
        plainBtn.tap()
        XCTAssertTrue(findText(app, containing: "Small docs fix.").waitForExistence(timeout: 10), "Plain words explanation visible")

        let merge1 = findButton(app, containing: "Merge")
        XCTAssertTrue(merge1.waitForExistence(timeout: 10), "pr-1 Merge button visible")
        merge1.tap()

        XCTAssertTrue(findText(app, containing: "Merge PR #2?").waitForExistence(timeout: 15), "decision stack advanced to card 2")
        Thread.sleep(forTimeInterval: 0.3)
        let hold2 = findButton(app, containing: "Hold")
        XCTAssertTrue(hold2.waitForExistence(timeout: 10), "pr-2 Hold button visible")
        hold2.tap()

        Thread.sleep(forTimeInterval: 0.6)
        let sendNow = findButton(app, containing: "Send now")
        if sendNow.waitForExistence(timeout: 4), sendNow.isEnabled {
            sendNow.tap()
        }

        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-decisions-stack", timeout: 20) { events in
            guard let stack = events.first(where: { ($0["id"] as? String) == "cst2" }),
                  let cards = stack["cards"] as? [[String: Any]],
                  let c1 = cards.first(where: { ($0["id"] as? String) == "pr-1" }),
                  let c2 = cards.first(where: { ($0["id"] as? String) == "pr-2" }),
                  let d1 = c1["decision"] as? [String: Any],
                  let d2 = c2["decision"] as? [String: Any] else { return false }
            return (d1["option"] as? Int) == 0 && (d1["sent"] as? Bool) == true
                && (d2["option"] as? Int) == 1 && (d2["sent"] as? Bool) == true
        }
        app.terminate()
    }

    /// Scenario: done-next — tap next step "Send the code", verify server records chosen step and reply.
    func testDoneNextStepTap() throws {
        let h = try harness()
        let app = launch(task: "canary-done-next", pair: h.pair)
        let step = findButton(app, containing: "Send the code")
        XCTAssertTrue(step.waitForExistence(timeout: 20), "done-next step button visible")
        waitUntilSettled(app)
        attach(app, "scenario-done-next")
        step.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-done-next") { events in
            let picked = events.contains { ($0["id"] as? String) == "cn2" && ($0["chosen"] as? Int) == 0 }
            let replied = events.contains { ($0["kind"] as? String) == "user" && (($0["text"] as? String) ?? "").contains("NEXT-STEP-5521") }
            return picked && replied
        }
        app.terminate()
    }

    /// Scenario: media-out — verify image loads from /media, tap to open full-screen MediaViewer, then close.
    func testMediaOutPreviewAndViewer() throws {
        let h = try harness()
        let app = launch(task: "canary-media-out", pair: h.pair)
        XCTAssertTrue(findText(app, containing: "media ok").waitForExistence(timeout: 20), "media-out done card visible")
        let img = app.descendants(matching: .any)["media-image"].firstMatch
        XCTAssertTrue(img.waitForExistence(timeout: 20), "card image loaded from /media")
        waitUntilSettled(app)
        XCTAssertGreaterThan(img.frame.width, 20)
        XCTAssertGreaterThan(img.frame.height, 20)
        attach(app, "scenario-media-out")
        img.tap()
        let close = app.buttons["Close"]
        XCTAssertTrue(close.waitForExistence(timeout: 10), "full-screen MediaViewer opened")
        attach(app, "scenario-media-viewer")
        close.tap()
        app.terminate()
    }
}
