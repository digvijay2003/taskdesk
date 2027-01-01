import XCTest
@testable import Dreamshift

/// The short form of a count (ShortCount.swift): every case of web/count.cases.json, the same cases
/// kit/test/count.test.mjs and Android's ShortCountTest run.
final class ShortCountTests: XCTestCase {
    struct Cases: Decodable { var cases: [Case] }
    struct Case: Decodable {
        var name: String
        var n: Double
        var sep: String?
        var text: String
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ShortCountTests.self).url(forResource: "count.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(cases.count, 20)
        for c in cases { XCTAssertEqual(ShortCount.text(c.n, sep: c.sep ?? "."), c.text, c.name) }
    }
}
