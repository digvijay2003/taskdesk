import XCTest
@testable import Dreamshift

/// Shared v0.6.0 rebrand reveal state machine cases (web/brand.cases.json, web/brand.test.ts, Android BrandRevealTest).
final class BrandRevealTests: XCTestCase {
    struct Cases: Decodable {
        var cases: [Case]
        struct Case: Decodable {
            var name: String
            var existingUser: Bool
            var revealed: Bool
            var override: BrandOverride?
            var brand: Brand
            var showReveal: Bool
        }
    }

    func testSharedCases() throws {
        let url = try XCTUnwrap(Bundle(for: BrandRevealTests.self).url(forResource: "brand.cases", withExtension: "json"))
        let list = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(list.count, 6)
        for c in list {
            let got = BrandRules.decide(existingUser: c.existingUser, revealed: c.revealed, override: c.override)
            XCTAssertEqual(got, BrandDecision(brand: c.brand, showReveal: c.showReveal), c.name)
        }
    }

    func testParseOverride() {
        XCTAssertEqual(BrandRules.parseOverride("reveal"), .reveal)
        XCTAssertEqual(BrandRules.parseOverride(" TASKDESK "), .taskdesk)
        XCTAssertEqual(BrandRules.parseOverride("Dreamshift"), .dreamshift)
        XCTAssertNil(BrandRules.parseOverride("other"))
        XCTAssertNil(BrandRules.parseOverride(nil))
    }
}
