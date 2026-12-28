import XCTest

/// The chat holds still while the person reads (.claude/rules/chat-scroll.md): scrolled up into the middle of a long
/// message, new rows that come in (a tool step, the agent's messages; `-demoIncoming`, Demo.swift) never move the text
/// in view. Real touches in the simulator; the long demo chat (`-demoLong 1`) has more rows than one page, so the
/// oldest shown row would drop out at the top with each new one.
final class ChatHoldTests: XCTestCase {
    private let title = "Write the v2.5 release notes"
    private let chatLine = "Keep it short for settings"

    override func setUpWithError() throws { continueAfterFailure = false }

    private func until(_ e: XCUIElement, _ format: String, timeout: TimeInterval = 10) -> Bool {
        let done = XCTNSPredicateExpectation(predicate: NSPredicate(format: format), object: e)
        return XCTWaiter().wait(for: [done], timeout: timeout) == .completed
    }

    private var modeArgs: [String] {
        guard let v = ProcessInfo.processInfo.environment["CHAT_LIST"], !v.isEmpty else { return [] }
        return ["-chatListLazy", v]
    }

    /// The chat's texts on screen with their place, by label (only labels that show once), from one snapshot: inside
    /// the chat's scroll/collection view (preferring `chatList`, else the tallest scroll view), between the top bar
    /// and the area covered by the new-message pill and reply box.
    private func visibleTexts(_ app: XCUIApplication) -> [String: CGFloat] {
        guard let root = try? app.snapshot() else { return [:] }
        let screen = root.frame
        var scrolls: [XCUIElementSnapshot] = []
        var identified: XCUIElementSnapshot?
        func find(_ e: XCUIElementSnapshot) {
            if e.identifier == "chatList", (e.elementType == .collectionView || e.elementType == .scrollView) {
                identified = e
            }
            if e.elementType == .scrollView || e.elementType == .collectionView { scrolls.append(e) }
            e.children.forEach(find)
        }
        find(root)
        guard let chat = identified ?? scrolls.max(by: { $0.frame.height < $1.frame.height }) else { return [:] }
        var seen: [String: CGFloat] = [:]
        var twice = Set<String>()
        func walk(_ e: XCUIElementSnapshot) {
            if e.elementType == .staticText, !e.label.isEmpty, e.frame.minY > screen.minY + 120, e.frame.maxY < screen.maxY - 220 {
                if seen[e.label] != nil { twice.insert(e.label) }
                seen[e.label] = e.frame.minY
            }
            e.children.forEach(walk)
        }
        walk(chat)
        for l in twice { seen[l] = nil }
        return seen
    }

    private func attach(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    /// Up in the older messages: new rows come in below, the text in view stays.
    func testReadingOlderMessagesHoldsStill() {
        holdsStill(args: [], drag: 0.40)
    }

    /// In the middle of the open card at the chat's end (taller than the screen): new rows come in above the card,
    /// and the card's text in view stays (it was pushed away before).
    func testReadingInTheMiddleOfTheCardHoldsStill() {
        holdsStill(args: ["-demoTallCard", "1"], drag: 0.15)
    }

    /// Opened and left alone at the newest message: the chat follows what comes in (no pill), the newest row shows
    /// above the reply box. Right after opening the chat used to settle a little above its exact end and count as
    /// scrolled up, so every new message showed the pill instead (TAS-527).
    func testOpenedChatFollowsNewMessages() {
        let app = XCUIApplication()
        app.launchArguments = ["-demoApp", "1", "-demoLong", "1", "-demoIncoming", "40"] + modeArgs
        app.launch()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", title + ",")).firstMatch
        XCTAssertTrue(until(row, "hittable == true", timeout: 30), "the long demo task is in the list")
        row.tap()
        let line = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", chatLine)).firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 20), "the chat opened")
        let state = app.staticTexts["chatScrollState"]
        let stateBefore = state.exists ? state.label : "?"
        attach(app, "opened")
        // The newest of the three rows that come in 40, 44 and 48 s after the start.
        let newest = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Added it to the notes'")).firstMatch
        XCTAssertTrue(newest.waitForExistence(timeout: 80), "the new rows came in")
        sleep(3)
        attach(app, "after")
        let why = "state when opened: \(stateBefore), now: \(state.exists ? state.label : "?")"
        let pill = app.buttons.matching(NSPredicate(format: "label CONTAINS 'new message'")).firstMatch
        XCTAssertFalse(pill.exists, "\(why); the pill shows instead of following")
        let reply = app.textViews.firstMatch
        let replyTop = reply.exists ? reply.frame.minY : app.windows.firstMatch.frame.maxY
        XCTAssertTrue(newest.frame.minY > 100 && newest.frame.maxY <= replyTop + 2, "\(why); the newest row is not in view (at \(Int(newest.frame.minY))–\(Int(newest.frame.maxY)), reply box at \(Int(replyTop)))")
        XCTAssertTrue(state.label.contains("atEnd=true"), why)
    }

    private func holdsStill(args: [String], drag: CGFloat) {
        let app = XCUIApplication()
        app.launchArguments = ["-demoApp", "1", "-demoLong", "1", "-demoIncoming", "40"] + modeArgs + args
        app.launch()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", title + ",")).firstMatch
        XCTAssertTrue(until(row, "hittable == true", timeout: 30), "the long demo task is in the list")
        row.tap()
        let expectedLine = args.contains("-demoTallCard") ? "Publish the v2.5 release notes now?" : chatLine
        let line = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", expectedLine)).firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 20), "the chat opened")
        sleep(2)
        // Up a little (into the card) or further (older messages), slowly (no fling), and let it settle.
        let w = app.windows.firstMatch
        w.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35))
            .press(forDuration: 0.05, thenDragTo: w.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35 + drag)), withVelocity: .slow, thenHoldForDuration: 0.3)
        sleep(2)
        let state = app.staticTexts["chatScrollState"]
        let stateBefore = state.exists ? state.label : "?"
        let replyBefore = app.textViews.firstMatch.exists ? app.textViews.firstMatch.frame.minY : -1
        let before = visibleTexts(app)
        XCTAssertFalse(before.isEmpty, "texts on screen")
        attach(app, "before")
        // The three new rows come in 40, 44 and 48 s after the start: the pill shows with the first message.
        let pill = app.buttons.matching(NSPredicate(format: "label CONTAINS 'new message'")).firstMatch
        XCTAssertTrue(pill.waitForExistence(timeout: 80), "the pill shows")
        sleep(8)
        attach(app, "after")
        let after = visibleTexts(app)
        var moved: [String] = []
        var same = 0
        for (label, y) in before {
            guard let y2 = after[label] else { moved.append("\(label.prefix(40)): gone"); continue }
            if abs(y2 - y) > 2 { moved.append("\(label.prefix(40)): \(Int(y)) → \(Int(y2))") } else { same += 1 }
        }
        let replyAfter = app.textViews.firstMatch.exists ? app.textViews.firstMatch.frame.minY : -1
        let why = "state before: \(stateBefore), after: \(state.exists ? state.label : "?"); reply box \(Int(replyBefore)) → \(Int(replyAfter))"
        XCTAssertTrue(moved.isEmpty, "\(why); the text in view moved: \(moved.prefix(2).joined(separator: "; "))")
        XCTAssertGreaterThan(same, 0)
    }
}
