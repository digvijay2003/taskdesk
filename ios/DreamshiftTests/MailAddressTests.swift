import XCTest
@testable import Dreamshift

/// What counts as a mail address: every case of web/mailaddr.cases.json, the same cases web/mailaddr.test.ts and the
/// Android app's MailAddressTest run.
final class MailAddressTests: XCTestCase {
    struct Cases: Decodable {
        var email: [Case]
        struct Case: Decodable { var name: String; var text: String; var ok: Bool }
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: MailAddressTests.self).url(forResource: "mailaddr.cases", withExtension: "json"))
        for c in try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).email {
            XCTAssertEqual(MailAddress.isEmail(c.text), c.ok, c.name)
        }
    }
}
