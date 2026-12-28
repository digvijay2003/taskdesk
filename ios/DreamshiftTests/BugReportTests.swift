import XCTest
@testable import Dreamshift

/// Bug reports (BugReport.swift, docs/bug-reports.md): the app's error log, the screenshot's size, the list's rows.
final class BugReportTests: XCTestCase {
    func testErrorRingKeepsTheLastTen() {
        var ring = ErrorRing()
        let t0 = Date(timeIntervalSince1970: 1_800_000_000)
        for i in 0 ..< 15 { ring.add("error \(i)", at: t0.addingTimeInterval(Double(i))) }
        XCTAssertEqual(ring.entries.count, ErrorRing.size)
        XCTAssertEqual(ring.entries.first?.message, "error 5")
        XCTAssertEqual(ring.entries.last?.message, "error 14")
        XCTAssertTrue(ring.lines.last?.hasSuffix(" error 14") == true)
    }

    func testErrorRingOneLineAndShort() {
        var ring = ErrorRing()
        ring.add("first\nsecond\r\nthird", at: Date())
        XCTAssertEqual(ring.entries.last?.message, "first second third")
        ring.add(String(repeating: "x", count: 1000), at: Date())
        XCTAssertEqual(ring.entries.last?.message.count, ErrorRing.maxLength + 1)
        ring.add("   ", at: Date())
        XCTAssertEqual(ring.entries.count, 2)
    }

    func testErrorRingSameMessageCountsOnce() {
        var ring = ErrorRing()
        let t0 = Date(timeIntervalSince1970: 1_800_000_000)
        ring.add("GET /api/tasks: offline", at: t0)
        ring.add("GET /api/tasks: offline", at: t0.addingTimeInterval(5))
        XCTAssertEqual(ring.entries.count, 1)
        XCTAssertEqual(ring.entries[0].at, t0.addingTimeInterval(5))
        ring.add("POST /api/x: 500", at: t0)
        ring.add("GET /api/tasks: offline", at: t0)
        XCTAssertEqual(ring.entries.count, 3)
    }

    func testScreenshotScale() {
        // A phone: 402 × 874 points at 3x is 2622 px tall, so it renders smaller.
        let s = Screenshot.scale(for: CGSize(width: 402, height: 874), screenScale: 3)
        XCTAssertEqual(874 * s, 2000, accuracy: 0.001)
        XCTAssertLessThan(s, 3)
        // Small enough already: the screen's own scale.
        XCTAssertEqual(Screenshot.scale(for: CGSize(width: 320, height: 568), screenScale: 2), 2)
        XCTAssertEqual(Screenshot.scale(for: .zero, screenScale: 3), 3)
    }

    func testReportRowsDecode() throws {
        let json = #"{"sending":true,"offers":false,"reports":[{"id":"r_1","at":1800000000000,"kind":"bug","source":"error","status":"sent","text":"","summary":"Tool failed","task":null},{"id":"r_2","at":1800000000000,"kind":"idea","source":"manual","status":"kept","text":"Dark mode","summary":null,"task":"t_1"}]}"#
        let page = try JSONDecoder().decode(BugReportsPage.self, from: Data(json.utf8))
        XCTAssertFalse(page.offers)
        XCTAssertEqual(page.reports.map(\.title), ["Tool failed", "Dark mode"])
        XCTAssertEqual(page.reports.map(\.statusText), ["Sent", "Kept, sent later"])
    }

    func testBugProposalDecodes() throws {
        let json = #"{"id":"e1","at":1,"kind":"ask","question":"Report this error to the Dreamshift team?","options":[{"label":"Send report","reply":"bug-send"}],"proposal":{"kind":"bug","report":"r_9"}}"#
        let e = try JSONDecoder().decode(ChatEvent.self, from: Data(json.utf8))
        XCTAssertEqual(e.proposal?.kind, "bug")
        XCTAssertEqual(e.proposal?.report, "r_9")
    }

    func testGithubFieldsDecode() throws {
        let json = #"{"sending":true,"offers":true,"repo":"example/taskdesk","github":"td-alice","reports":[{"id":"r_3","at":1800000000000,"kind":"bug","source":"manual","status":"github","text":"Card did not close","summary":null,"task":"t_1","githubTask":"t_2"}]}"#
        let page = try JSONDecoder().decode(BugReportsPage.self, from: Data(json.utf8))
        XCTAssertEqual(page.repo, "example/taskdesk")
        XCTAssertEqual(page.github, "td-alice")
        XCTAssertEqual(page.githubText, "Signed in as td-alice")
        XCTAssertEqual(page.reports.first?.githubTask, "t_2")
        XCTAssertEqual(page.reports.first?.statusText, "Taken to GitHub")
    }

    func testGithubFieldsMissingOrNull() throws {
        // An older server leaves them out; a person without a GitHub login gets null.
        let old = try JSONDecoder().decode(BugReportsPage.self, from: Data(#"{"sending":false,"offers":true,"reports":[]}"#.utf8))
        XCTAssertNil(old.repo)
        XCTAssertNil(old.github)
        let none = try JSONDecoder().decode(BugReportsPage.self, from: Data(#"{"sending":true,"offers":true,"repo":"example/taskdesk","github":null,"reports":[]}"#.utf8))
        XCTAssertNil(none.github)
        XCTAssertEqual(none.githubText, "Not signed in (the agent asks when needed)")
    }

    func testGithubNote() {
        let signedIn = BugReport.githubNote(repo: "example/taskdesk", signedIn: true)
        XCTAssertTrue(signedIn.contains("in example/taskdesk"))
        XCTAssertFalse(signedIn.contains("sign in"))
        XCTAssertTrue(BugReport.githubNote(repo: nil, signedIn: false).hasSuffix("It asks you to sign in to GitHub first."))
    }

    func testOfferPickText() throws {
        let json = #"{"id":"e2","at":1,"kind":"ask","question":"Report this error to the Dreamshift team?","options":[{"label":"Fix it on GitHub","reply":"bug-github"},{"label":"Send privately","reply":"bug-send"},{"label":"Never ask","reply":"bug-never"}],"proposal":{"kind":"bug","report":"r_9"}}"#
        let e = try JSONDecoder().decode(ChatEvent.self, from: Data(json.utf8))
        XCTAssertEqual(SuggestBar.result(e, 0), "Taken to GitHub")
        XCTAssertEqual(SuggestBar.result(e, 1), BugReport.sentText("sent"))
        XCTAssertEqual(SuggestBar.result(e, 2), "No more bug report offers")
    }

    /// #1322: a chat that does not load goes into the error log, and says whether it was the first load.
    func testChatLoadLogLine() {
        struct Offline: Error {}
        let first = ChatLoad.logLine(taskId: "t1", loaded: false, error: Offline())
        XCTAssertTrue(first.hasPrefix("Chat t1 did not load (first load): "))
        let later = ChatLoad.logLine(taskId: "t1", loaded: true, error: Offline())
        XCTAssertTrue(later.hasPrefix("Chat t1 did not load: "))
        let bad = DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "x"))
        XCTAssertTrue(ChatLoad.logLine(taskId: "t2", loaded: true, error: bad).hasPrefix("Chat t2 did not decode: "))
    }
}
