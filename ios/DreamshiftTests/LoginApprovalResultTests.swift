import XCTest
@testable import Dreamshift

final class LoginApprovalResultTests: XCTestCase {
    private func result(_ state: String, _ reason: String, connector: String? = nil) throws -> LoginApprovalResult {
        let linked = connector.map { #","connectors":[{"name":"drive","mode":"read","state":"\#($0)"}]"# } ?? ""
        let json = #"{"grant":{"state":"\#(state)","endedBy":"\#(reason)"}\#(linked)}"#
        return try JSONDecoder().decode(LoginApprovalResult.self, from: Data(json.utf8))
    }

    func testConsumedLoginAndConfirmedAccess() throws {
        let note = try result("ended", "used", connector: "active").note(kind: "secret", minutes: 120)
        XCTAssertTrue(note.ok)
        XCTAssertEqual(note.text, tr("Login approval used.") + "\n" + tr("Read access to {name} approved.", ["name": "drive"]))
    }

    func testFetchFailureStaysVisible() throws {
        let note = try result("ended", "error", connector: "ended").note(kind: "secret", minutes: 120)
        XCTAssertFalse(note.ok)
        XCTAssertEqual(note.text, tr("The login could not be fetched.") + "\n" + tr("Access to {name} not confirmed.", ["name": "drive"]))
    }

    func testIndependentResults() throws {
        let failed = try result("ended", "used", connector: "ended").note(kind: "secret", minutes: 120)
        XCTAssertFalse(failed.ok)
        XCTAssertTrue(failed.text.hasPrefix(tr("Login approval used.")))
        let mixed = try result("ended", "error", connector: "active").note(kind: "secret", minutes: 120)
        XCTAssertFalse(mixed.ok)
        XCTAssertTrue(mixed.text.hasSuffix(tr("Read access to {name} approved.", ["name": "drive"])))
    }

    func testOlderServerAndOtherEndReasons() throws {
        let old = try result("ended", "used").note(kind: "secret", minutes: 120)
        XCTAssertTrue(old.ok)
        XCTAssertEqual(old.text, tr("Login approval used."))
        XCTAssertTrue(try result("active", "").note(kind: nil, minutes: 120).ok)
        for reason in ["error", "time", "task", "replaced", "restart", "phone", "mac", "app", ""] {
            XCTAssertFalse(try result("ended", reason).note(kind: nil, minutes: 120).ok)
        }
        for state in ["denied", "expired", "pending", "approving"] {
            XCTAssertFalse(try result(state, "used").note(kind: nil, minutes: 120).ok)
        }
    }
}
