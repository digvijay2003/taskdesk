import XCTest
@testable import Dreamshift

/// Priority tasks (server `priority: {at, until}`, ms): on while set and not run out, pinned on top of their list.
final class PriorityTests: XCTestCase {
    private let now = 1_800_000_000_000.0

    private func task(_ json: String) throws -> TaskItem {
        try JSONDecoder().decode(TaskItem.self, from: Data(json.utf8))
    }
    private func json(_ id: String, priority: String?) -> String {
        let p = priority.map { #","priority":\#($0)"# } ?? ""
        return #"{"id":"\#(id)","title":"T","cwd":"/tmp","status":"input","busy":false,"pending":"ask","updatedAt":1\#(p)}"#
    }

    func testDecodesAndRunsOut() throws {
        let forever = try task(json("a", priority: #"{"at":1799999000000,"until":null}"#))
        XCTAssertEqual(forever.priority, TaskItem.Priority(at: 1_799_999_000_000, until: nil))
        XCTAssertTrue(forever.isPriority(now: now))
        XCTAssertNil(forever.priorityLeft(now: now))

        let hour = try task(json("b", priority: #"{"at":1799999000000,"until":1800002520000}"#))
        XCTAssertTrue(hour.isPriority(now: now))
        XCTAssertEqual(hour.priorityLeft(now: now), "42 min")
        XCTAssertEqual(hour.priorityLeft(now: now - 60 * 60_000), "1 h 42 min")
        XCTAssertFalse(hour.isPriority(now: 1_800_002_520_000))
        XCTAssertNil(hour.priorityLeft(now: 1_800_002_520_001))

        XCTAssertFalse(try task(json("c", priority: nil)).isPriority(now: now))
        XCTAssertFalse(try task(json("d", priority: "null")).isPriority(now: now))
    }

    func testPinnedKeepsTheOrder() throws {
        let list = try [
            task(json("1", priority: nil)),
            task(json("2", priority: #"{"at":1,"until":null}"#)),
            task(json("3", priority: nil)),
            task(json("4", priority: #"{"at":1,"until":5}"#)), // ran out
            task(json("5", priority: #"{"at":1,"until":null}"#)),
        ]
        XCTAssertEqual(Store.pinned(list, now: now).map(\.id), ["2", "5", "1", "3", "4"])
    }

    /// The banner while a quick answer is typed: every pop-up case of web/priority.cases.json, as the web and Android.
    func testPopupCases() throws {
        struct Case: Decodable { var name: String; var waiting: [String]; var seen: [String]; var answering: String?; var shows: String?; var left: [String] }
        struct File: Decodable { var popup: [Case] }
        func card(_ id: String) -> PriorityCard { PriorityCard(id: id, at: 1, pending: "ask", preview: nil) }
        let url = try XCTUnwrap(Bundle(for: PriorityTests.self).url(forResource: "priority.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        XCTAssertGreaterThanOrEqual(file.popup.count, 5)
        for c in file.popup {
            let waiting = c.waiting.map(card)
            let next = PriorityCard.next(waiting, seen: Set(c.seen.map(card)), answering: c.answering, open: nil)
            // No new card to show: the banner stays on the chat being answered while it waits.
            let shows = next.show?.id ?? c.answering.flatMap { c.waiting.contains($0) ? $0 : nil }
            XCTAssertEqual(shows, c.shows, c.name)
            // What is not in `seen` shows once the answer is done.
            XCTAssertEqual(waiting.filter { !next.seen.contains($0) }.map(\.id), c.left, c.name)
        }
    }

    /// Only here: a new card of the chat being answered counts as seen, and the chat on screen gets no banner.
    func testBannerOwnCardAndOpenChat() {
        let a = PriorityCard(id: "a", at: 1, pending: "ask", preview: nil), a2 = PriorityCard(id: "a", at: 2, pending: "ask", preview: nil)
        XCTAssertEqual(PriorityCard.next([a2], seen: [a], answering: "a", open: nil).seen, [a, a2])
        XCTAssertNil(PriorityCard.next([a], seen: [], answering: nil, open: "a").show)
    }

    func testOptimisticPatch() throws {
        var t = try task(json("a", priority: nil))
        let on = try XCTUnwrap(TaskPatch.of("priority", task: t, body: ["on": true, "minutes": 60]))
        on.apply(&t)
        XCTAssertTrue(t.isPriority)
        XCTAssertNotNil(t.priority?.until)
        XCTAssertTrue(on.shown(in: t))
        let off = try XCTUnwrap(TaskPatch.of("priority", task: t, body: ["on": false]))
        XCTAssertFalse(off.shown(in: t))
        off.apply(&t)
        XCTAssertFalse(t.isPriority)
    }

    func testDemoTurnsItOnAndOff() throws {
        Demo.reset()
        func t1() throws -> TaskItem? {
            try JSONDecoder().decode([TaskItem].self, from: Demo.handle(path: "/api/tasks", method: "GET", body: nil)).first { $0.id == "t1" }
        }
        _ = try Demo.handle(path: "/api/tasks/t1/priority", method: "POST", body: JSONSerialization.data(withJSONObject: ["on": true]))
        XCTAssertEqual(try t1()?.isPriority, true)
        XCTAssertNil(try t1()?.priority?.until)
        _ = try Demo.handle(path: "/api/tasks/t1/priority", method: "POST", body: JSONSerialization.data(withJSONObject: ["on": false]))
        XCTAssertEqual(try t1()?.isPriority, false)
    }

    /// Undo of a priority change: every case of web/priority.cases.json, as web/priority.test.ts and Android's PriorityTest.
    func testPriorityBackCases() throws {
        struct Back: Decodable { var on: Bool; var minutes: Int }
        struct Case: Decodable { var name: String; var before: TaskItem.Priority?; var back: Back }
        struct File: Decodable { var now: Double; var cases: [Case] }
        let url = try XCTUnwrap(Bundle(for: PriorityTests.self).url(forResource: "priority.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        XCTAssertGreaterThanOrEqual(file.cases.count, 5)
        for c in file.cases {
            let b = TaskItem.priorityBack(c.before, now: file.now)
            XCTAssertEqual(b.on, c.back.on, c.name)
            XCTAssertEqual(b.minutes, c.back.minutes, c.name)
        }
    }
}
