import XCTest

/// The chat with the card at its end, with real touches, for `SHOTS_ONLY=gestures scripts/ios-shots.sh` (it records
/// the simulator): fling up into the chat (the card scrolls away, the line above the reply box shows), tap the line
/// (back to the card's top), scroll slowly through the card, fling back down to the end.
/// It only drives the gestures; the video shows whether they flow.
final class CardGestureTests: XCTestCase {
    func testCardInChat() {
        let app = XCUIApplication()
        let env = ProcessInfo.processInfo.environment
        app.launchArguments = ["-demoPair", env["PAIR"] ?? "", "-demoOpen", env["TASK"] ?? "demo-tls"]
        app.launch()
        sleep(6)
        let w = app.windows.firstMatch
        func swipe(_ from: CGFloat, _ to: CGFloat, _ v: XCUIGestureVelocity) {
            let a = w.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: from))
            let b = w.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: to))
            a.press(forDuration: 0.05, thenDragTo: b, withVelocity: v, thenHoldForDuration: 0)
        }
        swipe(0.30, 0.80, .fast)   // 1. fling towards older messages: the card scrolls away with the chat
        sleep(2)
        let line = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Done' OR label BEGINSWITH 'Needs you'")).firstMatch
        if line.waitForExistence(timeout: 2) { line.tap() } // 2. the line above the reply box: back to the card's top
        sleep(2)
        swipe(0.70, 0.40, .slow)   // 3. scroll slowly through the card
        sleep(2)
        swipe(0.75, 0.20, .fast)   // 4. fling to the end
        sleep(2)
    }
}
