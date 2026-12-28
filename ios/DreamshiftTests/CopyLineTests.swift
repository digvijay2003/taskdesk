import XCTest
@testable import Dreamshift

/// Copy lines in markdown: every case of web/copyline.cases.json, the same cases web/copyline.test.ts runs for the web.
final class CopyLineTests: XCTestCase {
    struct Cases: Decodable { var cases: [Case] }
    struct Case: Decodable {
        var name: String
        var src: String
        var code: String?
        var note: String?
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: CopyLineTests.self).url(forResource: "copyline.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThan(cases.count, 5)
        for c in cases {
            let got = CopyLine.of(c.src)
            if let code = c.code {
                XCTAssertEqual(got, CopyLine(code: code, note: c.note ?? ""), c.name)
            } else {
                XCTAssertNil(got, c.name)
            }
        }
    }
}
