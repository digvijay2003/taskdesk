import XCTest
@testable import Dreamshift

/// An action held for the chat owner's OK: every case of web/held.cases.json, the same cases web/held.test.ts runs.
final class HeldTests: XCTestCase {
    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: HeldTests.self).url(forResource: "held.cases", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let cases = try XCTUnwrap(root["cases"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 3)
        for c in cases {
            let answer = try JSONSerialization.data(withJSONObject: c["answer"] as Any)
            XCTAssertEqual(Held.text(data: answer), c["text"] as? String, c["name"] as? String ?? "")
        }
    }
}
