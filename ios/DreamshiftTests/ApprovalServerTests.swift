import XCTest
@testable import Dreamshift

/// The approval popup after a server switch (ApprovalPrompt.swift): an answer of the server before never shows, and a
/// decision goes only to the server its request came from.
final class ApprovalServerTests: XCTestCase {
    private let a = Pairing(host: "100.64.0.1", port: 5272, token: String(repeating: "a", count: 32))
    private let b = Pairing(host: "100.64.0.2", port: 5272, token: String(repeating: "b", count: 32))

    func testAnswerOfTheCurrentServerShows() {
        XCTAssertTrue(ApprovalCenter.fits(asked: a, round: 3, current: a, now: 3))
    }

    func testAnswerOfTheServerBeforeASwitchIsDropped() {
        XCTAssertFalse(ApprovalCenter.fits(asked: a, round: 3, current: b, now: 4), "switched to another server while the read ran")
        XCTAssertFalse(ApprovalCenter.fits(asked: a, round: 3, current: nil, now: 4), "the last server went")
    }

    func testAnswerFromBeforeASwitchAndBackIsDropped() {
        // A → B → A while the read ran: reset() ran twice, so the answer is from before both.
        XCTAssertFalse(ApprovalCenter.fits(asked: a, round: 3, current: a, now: 5))
    }

    func testDecisionGoesToTheRequestsOwnServer() {
        XCTAssertEqual(ApprovalCenter.server(of: "l:1", items: ["l:1", "c:2"], failed: nil, source: a), a)
        XCTAssertEqual(ApprovalCenter.server(of: "l:9", items: [], failed: "l:9", source: a), a, "Try again after a failure")
    }

    #if DEBUG
    @MainActor func testCardUsesThePopupRequestAndItsOwnDenialRoute() {
        XCTAssertEqual(ApprovalCenter.demo("chat").filter { $0.chatID == "demo-workflow-idle" }.map(\.id), ["m:d2", "c:d4"])
        for (kind, path) in [("mac", "mac/d2"), ("sms", "sms/d3"), ("connector", "grants/d4"), ("card", "logins/d1"), ("secret", "logins/d5")] {
            let item = ApprovalCenter.demo(kind)[0]
            XCTAssertEqual(item.path + "/deny", "/api/vault/" + path + "/deny")
            XCTAssertEqual(item.chatID, kind == "card" || kind == "secret" ? nil : "t")
        }
    }
    #endif

    func testNoServerForARequestThatIsGone() {
        // After a switch (reset): no request, no server, so nothing is decrypted or sent anywhere.
        XCTAssertNil(ApprovalCenter.server(of: "l:1", items: [], failed: nil, source: nil))
        XCTAssertNil(ApprovalCenter.server(of: "l:1", items: ["c:2"], failed: nil, source: b))
    }
}
