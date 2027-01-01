import XCTest
@testable import Dreamshift

/// Mail text as a person reads it (MailText.swift): every case of web/mailtext.cases.json, the same cases
/// web/inbox-rules.test.ts and the Android app's MailTextTest run.
final class MailTextTests: XCTestCase {
    struct Cases: Decodable {
        var cases: [Case]
        struct Case: Decodable { var name: String; var text: String; var readable: String; var preview: String? }
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: MailTextTests.self).url(forResource: "mailtext.cases", withExtension: "json"))
        let list = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(list.count, 20)
        for c in list {
            XCTAssertEqual(MailText.readable(c.text), c.readable, c.name)
            if let want = c.preview { XCTAssertEqual(MailText.preview(c.text), want, c.name) }
        }
    }
}
