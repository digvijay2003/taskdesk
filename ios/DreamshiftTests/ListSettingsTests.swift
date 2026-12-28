import XCTest
@testable import Dreamshift

/// The person's own list settings as the phone applies them (ListSettings), the same rules as the web's App.tsx:
/// "Sort by urgency" (web/priority.ts rankFirst, its test in web/priority.test.ts), "Only my tasks" and Developer.
final class ListSettingsTests: XCTestCase {
    private func task(_ id: String, rank: Int? = nil, priority: Bool = false) throws -> TaskItem {
        let r = rank.map { #","rank":\#($0)"# } ?? ""
        let p = priority ? #","priority":{"at":1,"until":null}"# : ""
        let json = #"{"id":"\#(id)","title":"T","cwd":"/tmp","status":"input","busy":false,"pending":"ask","updatedAt":1\#(r)\#(p)}"#
        return try JSONDecoder().decode(TaskItem.self, from: Data(json.utf8))
    }

    private func personal(_ extra: String = "") throws -> PersonalSettings {
        let json = #"{"smartOrder":false,"bots":true,"onlyMine":false,"sameTask":false,"quietFyi":true,"fullContext":false\#(extra)}"#
        return try JSONDecoder().decode(PersonalSettings.self, from: Data(json.utf8))
    }

    func testRankDecodes() throws {
        XCTAssertEqual(try task("a", rank: 3).rank, 3)
        XCTAssertNil(try task("b").rank)
        let cleared = try JSONDecoder().decode(TaskItem.self, from: Data(#"{"id":"c","title":"T","cwd":"/","status":"input","busy":false,"updatedAt":1,"rank":null}"#.utf8))
        XCTAssertNil(cleared.rank)
    }

    /// The web's case: ranked tasks by rank, the rest keep their order.
    func testRankFirstLikeTheWeb() throws {
        let list = try [task("a"), task("b", rank: 2), task("c", rank: 1), task("d")]
        XCTAssertEqual(ListSettings.rankFirst(list).map(\.id), ["c", "b", "a", "d"])
    }

    func testRankFirstIsStableAndLeavesAnUnrankedList() throws {
        let plain = try ["a", "b", "c", "d", "e"].map { try task($0) }
        XCTAssertEqual(ListSettings.rankFirst(plain).map(\.id), ["a", "b", "c", "d", "e"])
        let same = try [task("a", rank: 1), task("b"), task("c", rank: 1), task("d")]
        XCTAssertEqual(ListSettings.rankFirst(same).map(\.id), ["a", "c", "b", "d"])
        XCTAssertEqual(ListSettings.rankFirst([]).map(\.id), [])
    }

    /// Priority tasks still win on top (Store.pinned after rankFirst, as the web's priorityFirst after rankFirst).
    func testPriorityStaysOnTop() throws {
        let list = try [task("x", rank: 1), task("p", priority: true), task("y")]
        XCTAssertEqual(Store.pinned(ListSettings.rankFirst(list), now: 2).map(\.id), ["p", "x", "y"])
    }

    func testOnlyMineForcesMineAndHidesTheSwitch() {
        XCTAssertEqual(ListSettings.who(pick: .all, onlyMine: true), .mine)
        XCTAssertEqual(ListSettings.who(pick: .all, onlyMine: false), .all)
        XCTAssertEqual(ListSettings.who(pick: .mine, onlyMine: false), .mine)
        XCTAssertTrue(ListSettings.showsWho(multiplayer: true, onlyMine: false))
        XCTAssertFalse(ListSettings.showsWho(multiplayer: true, onlyMine: true))
        XCTAssertFalse(ListSettings.showsWho(multiplayer: false, onlyMine: false))
    }

    /// web/features.ts featureOn: the own switch wins, else on once a task ran in a git folder; unknown: as before (on).
    func testDeveloper() throws {
        XCTAssertTrue(ListSettings.developer(nil))
        XCTAssertTrue(ListSettings.developer(try personal())) // a server from before the switch
        XCTAssertFalse(ListSettings.developer(try personal(#","gitSeen":false,"features":{}"#)))
        XCTAssertTrue(ListSettings.developer(try personal(#","gitSeen":true,"features":{}"#)))
        XCTAssertFalse(ListSettings.developer(try personal(#","gitSeen":true,"features":{"developer":false}"#)))
        XCTAssertTrue(ListSettings.developer(try personal(#","gitSeen":false,"features":{"developer":true}"#)))
        XCTAssertFalse(ListSettings.developer(try personal(#","gitSeen":false"#)))
    }
}
