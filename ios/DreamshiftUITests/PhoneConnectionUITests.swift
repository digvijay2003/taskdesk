import XCTest

/// Layer 4 iOS simulator UI smoke tests (#1058): launch paired in demo mode, reopen from background without
/// crashing (#1003), and open directly into a task as a notification tap does (#1002).
final class PhoneConnectionUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testOpenIdlePersonalAssistantFromBots() {
        let app = XCUIApplication()
        app.launchArguments = ["-demoApp", "1", "-demoTeam", "1", "-demoAssistant", "1", "-demoTab", "bots"]
        app.launch()
        let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Personal Assistant")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        row.tap()
        // Only the single-task endpoint supplies this title.
        XCTAssertTrue(app.buttons["Personal Assistant chat"].waitForExistence(timeout: 10))
    }

    func testDemoReopenAndNotificationOpenStayAlive() {
        let app = XCUIApplication()
        app.launchArguments = ["-demoApp", "1"]
        app.launch()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 15))

        // Background and immediately reopen (exercises the #1003 foreground lifecycle).
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))

        // Relaunch directly into a task (exercises the notification-tap deep-link route, #1002).
        app.terminate()
        app.launchArguments = ["-demoApp", "1", "-demoOpen", "t1"]
        app.launch()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 15))
    }

    /// A swipe in from the left edge goes back everywhere a page looks pushed: a tile page (Archived), which swaps the
    /// list in place, and an open chat, which the split view pushes (EdgeSwipeBack.swift, the UINavigationController
    /// extension in TaskListView.swift).
    func testEdgeSwipeGoesBack() {
        let app = XCUIApplication()
        app.launchArguments = ["-demoApp", "1", "-demoSection", "archived"]
        app.launch()
        let archived = app.navigationBars["Archived"]
        XCTAssertTrue(archived.waitForExistence(timeout: 20))
        edgeSwipe(app)
        XCTAssertTrue(waitGone(archived, 5), "the swipe from the left edge did not leave Archived")

        app.terminate()
        app.launchArguments = ["-demoApp", "1", "-demoOpen", "t1"]
        app.launch()
        let back = app.navigationBars.buttons["Chats"]
        XCTAssertTrue(back.waitForExistence(timeout: 20))
        edgeSwipe(app)
        XCTAssertTrue(waitGone(back, 5), "the swipe from the left edge did not close the chat")
    }

    /// Settings › To-dos › a group: a name typed but not confirmed with Return stays when a colour is picked, and is
    /// saved when the page is left (TodoGroupView in TodoSettings.swift).
    func testTypedGroupNameStaysWhenColourIsPicked() {
        let app = XCUIApplication()
        app.launchArguments = ["-demoApp", "1", "-demoSettings", "1", "-demoTodos", "1"]
        app.launch()
        let group = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Company")).firstMatch
        XCTAssertTrue(group.waitForExistence(timeout: 20))
        group.tap()
        let name = app.textFields.firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 10))
        name.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        name.typeText(" Berlin")
        XCTAssertEqual(name.value as? String, "Company Berlin")
        let colour = app.buttons["Colour #16a34a"]
        colour.tap()
        let picked = expectation(for: NSPredicate(format: "isSelected == true"), evaluatedWith: colour)
        wait(for: [picked], timeout: 10)
        XCTAssertEqual(name.value as? String, "Company Berlin", "picking a colour threw away the typed name")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Company Berlin")).firstMatch.waitForExistence(timeout: 10),
                      "the typed name was not saved when the page was left")
    }

    /// The search field on the Scheduled page filters its rows, as on Chats, Later and Archived.
    func testSearchFiltersScheduled() {
        let app = XCUIApplication()
        app.launchArguments = ["-demoApp", "1", "-demoSection", "workflows"]
        app.launch()
        let chat = app.staticTexts["Nightly dependency check"]
        XCTAssertTrue(chat.waitForExistence(timeout: 20))
        let search = app.textFields["Search chats"]
        search.tap()
        search.typeText("nightly")
        XCTAssertTrue(chat.exists, "a chat that matches is gone")
        search.typeText(" invoice")
        XCTAssertTrue(waitGone(chat, 5), "a chat that does not match is still listed")
    }

    private func edgeSwipe(_ app: XCUIApplication) {
        let w = app.windows.firstMatch
        let a = w.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 2, dy: 0))
        let b = w.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.5))
        a.press(forDuration: 0.05, thenDragTo: b, withVelocity: .default, thenHoldForDuration: 0)
    }

    private func waitGone(_ e: XCUIElement, _ timeout: TimeInterval) -> Bool {
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: e)
        return XCTWaiter().wait(for: [gone], timeout: timeout) == .completed
    }
}
