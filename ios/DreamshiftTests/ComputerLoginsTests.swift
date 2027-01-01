import XCTest
@testable import Dreamshift

/// How the paired computer approves (ComputerLogins.check): from the logins page's `computers`, or the one `mac` an
/// older server sends.
final class ComputerLoginsTests: XCTestCase {
    private func mac(_ fields: String = "") throws -> VaultMac {
        try JSONDecoder().decode(VaultMac.self, from: Data(#"{"connected":true,"paired":true,"grants":[]\#(fields)}"#.utf8))
    }
    private func logins(_ fields: String) throws -> WebLoginsPage {
        try JSONDecoder().decode(WebLoginsPage.self, from: Data(#"{"person":"p","minutes":60,"vaults":[],"grants":[]\#(fields)}"#.utf8))
    }

    /// An older server: no platform and no presence anywhere, a Mac with Touch ID.
    func testOlderServerIsAMacWithTouchID() throws {
        let page = try logins(#","mac":{"publicKey":"k","host":"mac.local","code":"c"}"#)
        XCTAssertNil(page.computers)
        XCTAssertEqual(ComputerLogins.check(try mac(), logins: page), "Touch ID")
        XCTAssertEqual(ComputerLogins.check(try mac(), logins: nil), "Touch ID")
    }

    /// An older server sends only `mac` (no `computers` list): its presence still counts.
    func testOlderServerSendsOnlyMac() throws {
        let page = try logins(#","mac":{"publicKey":"k","host":"pc","code":"c","platform":"windows","presence":"hello"}"#)
        XCTAssertEqual(ComputerLogins.check(try mac(#","platform":"windows""#), logins: page), "Windows Hello")
        let newer = try logins(#","computers":[{"publicKey":"k","host":"pc","code":"c","platform":"windows","presence":"dialog"}]"#)
        XCTAssertEqual(ComputerLogins.check(try mac(#","platform":"windows""#), logins: newer), tr("a confirmation in the desktop app"))
    }
}
