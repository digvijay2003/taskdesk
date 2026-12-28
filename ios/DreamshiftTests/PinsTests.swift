import XCTest
@testable import Dreamshift

/// Pinned tasks: every case of web/pins.cases.json, the same cases web/pins.test.ts and Android's PinsTest run.
final class PinsTests: XCTestCase {
    struct File: Decodable { var tasks: [T]; var cases: [Case]; var after: [After]; var order: [Order] }
    struct T: Decodable { var id: String; var status: String; var pins: [String: Double]?; var pinned: Double?; var owner: String? }
    struct Case: Decodable { var name: String; var task: String; var who: String; var at: Double; var pinned: Bool }
    struct After: Decodable { var name: String; var task: String; var who: String; var on: Bool; var now: Double; var pins: [String: Double] }
    struct Order: Decodable { var name: String; var who: String; var ids: [String] }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: PinsTests.self).url(forResource: "pins.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        let tasks = try file.tasks.map { t -> TaskItem in
            var o: [String: Any] = ["id": t.id, "title": t.id, "cwd": "/", "status": t.status, "busy": false, "updatedAt": 0]
            if let p = t.pins { o["pins"] = p }
            if let p = t.pinned { o["pinned"] = p }
            if let w = t.owner { o["owner"] = w }
            return try JSONDecoder().decode(TaskItem.self, from: JSONSerialization.data(withJSONObject: o))
        }
        func task(_ id: String) -> TaskItem { tasks.first { $0.id == id }! }
        XCTAssertGreaterThan(file.cases.count, 5)
        for c in file.cases {
            XCTAssertEqual(Pins.at(task(c.task), c.who), c.at, "\(c.name): at")
            XCTAssertEqual(Pins.isPinned(task(c.task), c.who), c.pinned, "\(c.name): pinned")
        }
        for c in file.after {
            XCTAssertEqual(Pins.after(task(c.task), c.who, on: c.on, now: c.now), c.pins, c.name)
        }
        for c in file.order {
            XCTAssertEqual(Pins.group(tasks, c.who).map(\.id), c.ids, c.name)
        }
    }
}
