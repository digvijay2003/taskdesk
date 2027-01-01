import XCTest
@testable import Dreamshift

/// A vault's slug (the sealed box's AAD names it, so it must be the server's exactly): every case of
/// web/vaultslug.cases.json, the same the server, the desktop app and Android run.
final class VaultSlugTests: XCTestCase {
    struct Cases: Decodable { var slugs: [Slug] }
    struct Slug: Decodable { var name: String; var slug: String }

    func testSharedCases() throws {
        let url = try XCTUnwrap(Bundle(for: VaultSlugTests.self).url(forResource: "vaultslug.cases", withExtension: "json"))
        let c = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(c.slugs.count, 20)
        for s in c.slugs { XCTAssertEqual(LoginsKey.slugOf(s.name), s.slug, s.name.debugDescription) }
    }
}
