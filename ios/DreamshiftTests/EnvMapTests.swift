import XCTest
@testable import Dreamshift

final class EnvMapTests: XCTestCase {
    private struct Cases: Decodable {
        struct Fit: Decodable {
            struct Size: Decodable { let w: Double; let h: Double }
            struct Expected: Decodable { let s: Double; let x: Double; let y: Double; let h: Double }
            let view: Size
            let world: Size
            let full: Bool
            let want: Expected
        }
        struct Scenario: Decodable {
            struct Layout: Decodable {
                struct Point: Decodable { let x: Double; let y: Double }
                struct Pill: Decodable { let id: String }
                let w: Double
                let h: Double
                let cardW: Double
                let nodes: [String: Point]
                let pills: [Pill]
            }
            let name: String
            let devices: [EnvDevice]
            let narrow: Layout
            let wide: Layout
        }
        let fit: [Fit]
        let scenarios: [Scenario]
    }

    private func fixtures() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: EnvMapTests.self).url(forResource: "envmap.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testCardLayoutMatchesWeb() throws {
        for scenario in try fixtures().scenarios {
            for (wide, expected) in [(false, scenario.narrow), (true, scenario.wide)] {
                let layout = EnvMap.layoutMap(scenario.devices, wide: wide)
                XCTAssertEqual(layout.w, expected.w, scenario.name)
                XCTAssertEqual(layout.h, expected.h, scenario.name)
                XCTAssertEqual(layout.cardW, expected.cardW, scenario.name)
                XCTAssertEqual(layout.nodes, expected.nodes.mapValues { EnvMap.Pt(x: $0.x, y: $0.y) }, scenario.name)
                XCTAssertEqual(layout.pills.map(\.id), expected.pills.map(\.id), scenario.name)
            }
        }
    }

    func testFitsTheInlineMapAndFullSizeView() throws {
        for test in try fixtures().fit {
            let fit = EnvMap.fitView(view: (test.view.w, test.view.h), world: (test.world.w, test.world.h), full: test.full)
            XCTAssertEqual(fit.v.s, test.want.s, accuracy: 1e-6)
            XCTAssertEqual(fit.v.x, test.want.x, accuracy: 1e-6)
            XCTAssertEqual(fit.v.y, test.want.y, accuracy: 1e-6)
            XCTAssertEqual(fit.h, test.want.h)
        }
    }

    /// An older server's network devices carry no `kind`: each is a computer; a newer server's kind is kept.
    func testDeviceWithoutKindIsAComputer() throws {
        let json = #"{"places":[],"servers":[],"hub":"server","hubName":"Box","client":{"kind":"phone","name":"iPhone"},"devices":[{"id":"old","name":"Old one","online":true},{"id":"p","name":"Pixel","online":true,"kind":"phone"},{"id":"s","name":"VPS","online":false,"kind":"server"}]}"#
        let input = try JSONDecoder().decode(EnvInput.self, from: Data(json.utf8))
        XCTAssertNil(input.devices.first?.kind)
        let kinds = Dictionary(uniqueKeysWithValues: EnvMap.envDevices(input).map { ($0.id, $0.kind) })
        XCTAssertEqual(kinds["device:old"], .computer)
        XCTAssertEqual(kinds["device:p"], .phone)
        XCTAssertEqual(kinds["device:s"], .server)
    }
}
