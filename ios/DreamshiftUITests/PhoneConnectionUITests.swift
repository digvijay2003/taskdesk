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
