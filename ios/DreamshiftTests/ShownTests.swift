import XCTest
@testable import Dreamshift

/// What an approval shows is drawn from the text Face ID signs (docs/logins.md): every case of server/shown.cases.json,
/// made by the server's own code (scripts/shown-cases.ts), so the iPhone's lines and vault slugs are the server's and
/// the Mac's.
final class ShownTests: XCTestCase {
    struct Cases: Decodable { var changes: [Change]; var slugs: [Slug] }
    struct Change: Decodable { var text: String; var lines: [String] }
    struct Slug: Decodable { var name: String; var slug: String }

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

    func testSlugs() throws {
        for s in try cases().slugs { XCTAssertEqual(LoginsKey.slugOf(s.name), s.slug, s.name) }
    }
}
