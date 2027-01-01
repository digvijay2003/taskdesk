import XCTest
@testable import Dreamshift

/// The issue key rule (IssueKey.swift): every case of web/issuekey.cases.json, the same cases web/issuekey.test.ts and
/// Android's IssueKeyTest run.
final class IssueKeyTests: XCTestCase {
    struct Cases: Decodable { var cases: [Case] }
    struct Case: Decodable { var `in`: String; var title: String; var key: String? }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: IssueKeyTests.self).url(forResource: "issuekey.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThan(cases.count, 0)
        for c in cases {
            let got = IssueKey.split(c.in)
            XCTAssertEqual(got.title, c.title, c.in)
            XCTAssertEqual(got.key, c.key, c.in)
        }
    }
}
