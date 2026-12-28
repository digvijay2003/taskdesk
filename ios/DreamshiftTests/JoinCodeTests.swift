import XCTest
@testable import Dreamshift

/// The one-time code of Environments › Add phone / Add computer (JoinCode, NetworkView.swift): the server's `expires`
/// is read with or without fractions of a second, and the note under the code names where a computer pastes it.
final class JoinCodeTests: XCTestCase {
    func testExpiresWithFractions() {
        let j = JoinCode(kind: "desktop", code: "abc", expires: "2026-12-18T12:30:00.123Z")
        XCTAssertNotNil(j.expires)
        XCTAssertEqual(j.id, "abc")
    }

    func testExpiresWithoutFractions() {
        XCTAssertNotNil(JoinCode(kind: "phone", code: "abc", expires: "2026-12-18T12:30:00Z").expires)
    }

    func testUnreadableExpiresStillShowsTheCode() {
        let j = JoinCode(kind: "desktop", code: "abc", expires: "soon")
        XCTAssertNil(j.expires)
        XCTAssertFalse(j.footer.isEmpty)
    }

    func testOnlyAComputerNamesWhereToPaste() {
        let computer = JoinCode(kind: "desktop", code: "abc", expires: "2026-12-18T12:30:00Z").footer
        let phone = JoinCode(kind: "phone", code: "abc", expires: "2026-12-18T12:30:00Z").footer
        XCTAssertTrue(computer.contains("Add Server"))
        XCTAssertFalse(phone.contains("Add Server"))
    }
}
