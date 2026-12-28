import os
import XCTest

/// Typing measurement for CI (`.github/workflows/ios.yml` with `shots=self`; .claude/rules/mobile-smooth.md,
/// "Measuring it"). Launches the demo with `-typingProbe <case>`: a few seconds after the reply box gets the focus,
/// the app types into it itself (`TypingProbe.swift`) and logs the frames. No XCUITest query runs during the window.
/// Set `CHAT_LIST=0` (stack), `CHAT_LIST=1` (lazy), or `CHAT_LIST=ab` (both on the same runner for clean A/B numbers).
final class TypingPerfTests: XCTestCase {
    private let log = Logger(subsystem: "typingprobe", category: "typing")
    private let shortTitle = "Nightly dependency check"
    private let longTitle = "Write the v2.5 release notes"
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    override func setUpWithError() throws { continueAfterFailure = false }

    private var modes: [(suffix: String, args: [String])] {
        switch env["CHAT_LIST"]?.lowercased() {
        case "1", "lazy":
            return [("-lazy", ["-chatListLazy", "1"])]
        case "0", "stack":
            return [("-stack", ["-chatListLazy", "0"])]
        case "ab":
            return [("-stack", ["-chatListLazy", "0"]), ("-lazy", ["-chatListLazy", "1"])]
        default:
            return [("", [])]
        }
    }

    private func launch(_ name: String, _ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        let count = env["LONG_COUNT"] ?? "60"
        app.launchArguments = ["-demoApp", "1", "-demoLong", "1", "-demoLongCount", count,
                               "-typingProbe", name] + extra
        if let wait = env["WAIT"], !wait.isEmpty { app.launchArguments += ["-typingProbeDelay", wait] }
        app.launch()
        return app
    }

    private func row(_ app: XCUIApplication, _ title: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    }

    /// Opens the chat (or finds it open, `-demoOpen`) and returns its reply box.
    private func open(_ app: XCUIApplication, _ title: String, opened: Bool) -> XCUIElement {
        let box = app.textFields["composer-input"]
        if !opened {
            let r = row(app, title)
            if !r.waitForExistence(timeout: 30) {
                // The short task is further down the long list.
                for _ in 0 ..< 12 where !r.isHittable { app.windows.firstMatch.swipeUp() }
            }
            XCTAssertTrue(r.waitForExistence(timeout: 10), "row \(title)")
            r.tap()
        }
        XCTAssertTrue(box.waitForExistence(timeout: 40), "reply box")
        return box
    }

    /// Scrolls up several screens so earlier rows are loaded and stays scrolled up (the scrolled-up long-chat case).
    private func scrollUpPages(_ app: XCUIApplication, stayUp: Bool) {
        let w = app.windows.firstMatch
        for _ in 0 ..< 15 { w.swipeDown(velocity: .fast) }
        if !stayUp {
            for _ in 0 ..< 15 { w.swipeUp(velocity: .fast) }
        }
    }

    private func runOne(_ name: String, short: Bool = false, paged: Bool = false, stayUp: Bool = false, busy: Bool = false, extra: [String] = []) {
        let baseExtra = (busy ? ["-demoBusy", "300", "-demoOpen", "t9"] : []) + extra
        let app = launch(name, baseExtra)
        let box = open(app, short ? shortTitle : longTitle, opened: busy || extra.contains("-demoOpen"))
        if paged { scrollUpPages(app, stayUp: stayUp) }
        box.tap()
        log.log("READY \(name, privacy: .public)")
        // The app waits 5 s (or WAIT) after the focus, then types for 10 s. No query in that window: it would walk the
        // whole accessibility tree on the app's main thread. The end shows in the app's own log.
        let window = XCTestExpectation(description: "typing window")
        _ = XCTWaiter.wait(for: [window], timeout: 18 + (Double(env["WAIT"] ?? "") ?? 0))
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
        app.terminate()
    }

    private func run(_ name: String, short: Bool = false, paged: Bool = false, stayUp: Bool = false, busy: Bool = false, extra: [String] = []) {
        for m in modes {
            runOne(name + m.suffix, short: short, paged: paged, stayUp: stayUp, busy: busy, extra: extra + m.args)
        }
    }

    func testTypingShort() { run("short", short: true, extra: ["-demoOpen", "t6"]) }
    func testTypingLongFresh() { run("long-fresh") }
    func testTypingLongPaged() { run("long-paged", paged: true, stayUp: true) }
    func testTypingLongBusy() { run("long-busy", busy: true) }
    func testTypingLong1150() {
        run("long-1150", paged: true, stayUp: true, extra: ["-demoLongCount", "230", "-demoOpen", "t9"])
    }
}
