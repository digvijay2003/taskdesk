import XCTest
@testable import Dreamshift

/// The approval popup's text rules (ApprovalPrompt.swift; Android's Approve.repeatsSite / source has the same cases).
final class ApprovalFaceTests: XCTestCase {
    func testLoginTitleThatOnlyRepeatsTheSiteIsLeftOut() {
        XCTAssertTrue(ApprovalFace.repeatsSite("Salesforce", hosts: ["salesforce.com"]))
        XCTAssertTrue(ApprovalFace.repeatsSite("salesforce.com", hosts: ["salesforce.com"]))
        XCTAssertTrue(ApprovalFace.repeatsSite("GitHub", hosts: ["www.github.com"]))
        XCTAssertTrue(ApprovalFace.repeatsSite("", hosts: ["example.com"]))
    }

    func testLoginTitleThatSaysMoreStays() {
        XCTAssertFalse(ApprovalFace.repeatsSite("Salesforce (Admin)", hosts: ["salesforce.com"]))
        XCTAssertFalse(ApprovalFace.repeatsSite("Work account", hosts: ["salesforce.com"]))
    }

    func testSourceNamesVaultAndManagerOnce() {
        XCTAssertEqual(ApprovalFace.source([("Work", "onepassword")]), "Work · 1Password")
        XCTAssertEqual(ApprovalFace.source([("Private", "taskdesk"), ("Private", "taskdesk"), ("Team", "bitwarden")]), "Private · Dreamshift, Team · Bitwarden")
        XCTAssertEqual(ApprovalFace.source([("Old", nil)]), "Old")
        XCTAssertNil(ApprovalFace.source([]))
    }

    func testItemLineLeavesOutARepeatedTitle() {
        XCTAssertEqual(ApprovalFace.itemLine(nil, vault: "Work", manager: "onepassword"), "Work · 1Password")
        XCTAssertEqual(ApprovalFace.itemLine("Admin", vault: "Work", manager: nil), "Admin · Work")
    }
}
