import XCTest
@testable import Dreamshift

/// What an approval shows is drawn from the text Face ID signs (docs/logins.md): every case of server/shown.cases.json,
/// made by the server's own code (scripts/shown-cases.ts), so the iPhone's lines are the server's and the Mac's
/// (vault slugs: VaultSlugTests).
final class ShownTests: XCTestCase {
    struct Cases: Decodable { var changes: [Change] }
    struct Change: Decodable { var text: String; var lines: [String] }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: ShownTests.self).url(forResource: "shown.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testChangeLines() throws {
        let c = try cases()
        XCTAssertGreaterThan(c.changes.count, 5)
        for ch in c.changes {
            let s = try JSONDecoder().decode(Shown.self, from: Data(ch.text.utf8))
            XCTAssertEqual(ShownChange.lines(s), ch.lines, ch.text)
        }
    }
}
