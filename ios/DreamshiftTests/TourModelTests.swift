import XCTest
@testable import Dreamshift

/// The welcome tour's AI account picker (TourModel.swift): every case of web/tourmodel.cases.json, the same cases
/// web/tourmodel.test.ts and Android's TourModelTest run.
final class TourModelTests: XCTestCase {
    struct E: Decodable {
        var kind: String
        var agent: String?
        var label: String
        var installed: Bool?
        var installable: Bool?
        var entry: CatalogEntry {
            CatalogEntry(kind: kind, agent: agent, label: label, hint: "", installed: installed, installable: installable, multi: false)
        }
    }
    struct Part: Decodable { var open: Bool; var vendors: [String]; var ids: [String] }
    struct Choice: Decodable { var name: String; var entries: [E]; var plan: [String]; var pay: [String]; var agents: [Part]; var agentCount: Int }
    struct Go: Decodable { var entry: E; var kind: String; var name: String? }
    struct Cases: Decodable { var choices: [Choice]; var go: [Go] }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: TourModelTests.self).url(forResource: "tourmodel.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testChoices() throws {
        let all = try cases().choices
        XCTAssertGreaterThan(all.count, 2)
        for c in all {
            let got = TourModel.choices(c.entries.map(\.entry))
            XCTAssertEqual(got.plan.map(\.id), c.plan, c.name)
            XCTAssertEqual(got.pay.map(\.id), c.pay, c.name)
            XCTAssertEqual(got.agents.map(\.open), c.agents.map(\.open), c.name)
            XCTAssertEqual(got.agents.map(\.vendors), c.agents.map(\.vendors), c.name)
            XCTAssertEqual(got.agents.map { $0.entries.map(\.id) }, c.agents.map(\.ids), c.name)
            XCTAssertEqual(got.agentCount, c.agentCount, c.name)
        }
    }

    func testGo() throws {
        for c in try cases().go {
            let want: TourModel.Go = c.kind == "signin" ? .signin(c.name ?? "") : .continue
            XCTAssertEqual(TourModel.go(kind: c.entry.kind, agent: c.entry.agent, label: c.entry.label), want, c.entry.entry.id)
        }
    }
}
