import XCTest
@testable import Dreamshift

final class RelinkPromptTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1000)

    func testRequestAppearsDuringVisitWithoutPush() {
        var prompt = RelinkPrompt()
        prompt.beginVisit()
        XCTAssertFalse(prompt.shouldOpen(available: true, now: start))
        prompt.computer = "one"
        XCTAssertTrue(prompt.shouldOpen(available: true, now: start))
        // Neither another poll nor a late notification should interrupt the same visit.
        prompt.computer = "one"
        XCTAssertFalse(prompt.shouldOpen(available: true, now: start.addingTimeInterval(6)))
        XCTAssertFalse(prompt.shouldOpen(available: true, now: start.addingTimeInterval(720)))
    }

    func testUnchangedRequestWaitsForApprovalOrReturnToForeground() {
        var prompt = RelinkPrompt()
        prompt.computer = "one"
        XCTAssertFalse(prompt.shouldOpen(available: false, now: start))
        // Even a 304 can be the first chance to present the page.
        XCTAssertTrue(prompt.shouldOpen(available: true, now: start.addingTimeInterval(6)))
    }

    func testReturnHonoursTenMinuteInterval() {
        var prompt = RelinkPrompt()
        prompt.computer = "one"
        XCTAssertTrue(prompt.shouldOpen(available: true, now: start))
        prompt.beginVisit(now: start.addingTimeInterval(60))
        XCTAssertFalse(prompt.shouldOpen(available: true, now: start.addingTimeInterval(60)))
        XCTAssertFalse(prompt.shouldOpen(available: true, now: start.addingTimeInterval(600)))
        prompt.beginVisit(now: start.addingTimeInterval(601))
        XCTAssertTrue(prompt.shouldOpen(available: true, now: start.addingTimeInterval(601)))
    }

    func testOpeningByHandOrByTapCountsForThisVisit() {
        var prompt = RelinkPrompt()
        prompt.displayed("one", now: start)
        prompt.computer = "one"
        XCTAssertFalse(prompt.shouldOpen(available: true, now: start.addingTimeInterval(6)))
        prompt.computer = "two"
        XCTAssertTrue(prompt.shouldOpen(available: true, now: start.addingTimeInterval(6)))
    }

    func testNewComputerAndNewRequestCanOpenImmediately() {
        var prompt = RelinkPrompt()
        prompt.computer = "one"
        XCTAssertTrue(prompt.shouldOpen(available: true, now: start))
        prompt.computer = "two"
        XCTAssertTrue(prompt.shouldOpen(available: true, now: start))
        prompt.computer = nil
        XCTAssertFalse(prompt.shouldOpen(available: true, now: start))
        prompt.computer = "two"
        XCTAssertTrue(prompt.shouldOpen(available: true, now: start))
    }
}
