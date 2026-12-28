import XCTest
@testable import Dreamshift

/// The model picker's rows: every case of web/modelpicker.cases.json, the same cases web/modelpicker.test.ts and the
/// Android app's ModelRowsTest run.
final class ModelRowsTests: XCTestCase {
    struct Cases: Decodable {
        var rows: [RowCase]
        var initialTab: [TabCase]
        var kindTags: Tags
        struct Input: Decodable {
            var models: [ModelRows.Model]
            var providers: [ModelRows.Provider]
            var favs: [ModelRows.Pick]
            var recents: [ModelRows.Pick]
            var tab: String
            var q: String
            var open: [String]
            var auto: Bool
            var current: ModelRows.Pick
        }
        struct RowCase: Decodable { var name: String; var input: Input; var rows: [ModelRows.Row] }
        struct TabInput: Decodable { var providers: [ModelRows.Provider]; var favs: [ModelRows.Pick]; var recents: [ModelRows.Pick]?; var current: ModelRows.Pick; var auto: Bool? }
        struct TabCase: Decodable { var name: String; var input: TabInput; var tab: String }
        struct Tags: Decodable { var input: [ModelRows.Provider]; var tags: [String: String] }
    }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: ModelRowsTests.self).url(forResource: "modelpicker.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testRowCases() throws {
        let list = try cases().rows
        XCTAssertGreaterThanOrEqual(list.count, 13)
        for c in list {
            let i = c.input
            let got = ModelRows.rows(models: i.models, providers: i.providers, favs: i.favs, recents: i.recents, tab: i.tab, q: i.q, open: Set(i.open), auto: i.auto, current: i.current)
            XCTAssertEqual(got, c.rows, c.name)
        }
    }

    func testInitialTabCases() throws {
        for c in try cases().initialTab {
            let i = c.input
            XCTAssertEqual(ModelRows.initialTab(providers: i.providers, favs: i.favs, recents: i.recents ?? [], current: i.current, auto: i.auto ?? false), c.tab, c.name)
        }
    }

    func testKindTags() throws {
        let t = try cases().kindTags
        XCTAssertEqual(ModelRows.kindTags(t.input), t.tags)
    }

    func testRecentsNewestFirstWithoutAutomatic() {
        let d = UserDefaults(suiteName: "ModelRowsTests")!
        d.removePersistentDomain(forName: "ModelRowsTests")
        ModelRows.saveRecent(.init(provider: "claude", model: "opus"), d)
        ModelRows.saveRecent(.init(provider: "auto", model: "auto"), d)
        ModelRows.saveRecent(.init(provider: "codex", model: "gpt-5.5"), d)
        ModelRows.saveRecent(.init(provider: "claude", model: "opus"), d)
        XCTAssertEqual(ModelRows.recents(d), [.init(provider: "claude", model: "opus"), .init(provider: "codex", model: "gpt-5.5")])
    }
}
