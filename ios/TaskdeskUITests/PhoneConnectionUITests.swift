import XCTest

/// Layer 4 iOS simulator UI smoke tests (#1058): launch paired in demo mode, reopen from background without
/// crashing (#1003), and open directly into a task as a notification tap does (#1002).
final class PhoneConnectionUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testDemoReopenAndNotificationOpenStayAlive() {
        let app = XCUIApplication()
        app.launchArguments = ["-demoApp", "1"]
        app.launch()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 15))

        // Background and immediately reopen (exercises #1003 foreground/resetConnections lifecycle).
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
}
