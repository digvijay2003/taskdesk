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
}
