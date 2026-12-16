import XCTest
@testable import Taskdesk

final class ComputerPushTests: XCTestCase {
    func testSecuritySwitchIsARelinkRatherThanAnApprovalPopup() {
        let info = ["open": "mac", "grant": "relink-13"]
        XCTAssertFalse(ComputerPush.usesApprovalPopup(info))
        XCTAssertEqual(ComputerPush(info), .relink)
    }

    func testNewComputerNeedsABannerButDoesNotStartRelinking() {
        let info = ["open": "mac", "grant": "pair-42"]
        XCTAssertFalse(ComputerPush.usesApprovalPopup(info))
        XCTAssertEqual(ComputerPush(info), .pair)
    }

    func testApprovalsKeepTheirPopupWithoutASecondBanner() {
        for info in [["open": "mac", "grant": "abc"], ["open": "vault", "grant": "relink-13"], ["open": "mac"]] {
            XCTAssertTrue(ComputerPush.usesApprovalPopup(info))
            XCTAssertNil(ComputerPush(info))
        }
    }

    func testUnrelatedPushCannotOpenTheComputer() {
        let info = ["taskId": "t1", "grant": "relink-13"]
        XCTAssertFalse(ComputerPush.usesApprovalPopup(info))
        XCTAssertNil(ComputerPush(info))
    }
}
