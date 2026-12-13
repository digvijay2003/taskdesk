import XCTest
@testable import Taskdesk

/// The Issues tab's lanes follow the web board (web/issues.ts laneOf, dropInto; web/Issues.tsx the lane order).
final class IssueRulesTests: XCTestCase {
    private func issue(_ id: String, _ status: String, _ assignee: String?, order: Double = 0, at: Double = 0, due: String? = nil, doneAt: Double? = nil, priority: Int = 0, text: String? = nil, updatedAt: Double? = nil) -> Issue {
        Issue(id: id, key: id.uppercased(), text: text ?? id, status: status, priority: priority, labels: [], assignee: assignee, creator: "me", due: due, order: order, doneAt: doneAt, at: at, updatedAt: updatedAt ?? at)
    }

    func testLaneOf() {
        XCTAssertEqual(IssueRules.lane(issue("a", "done", "me")), .done)
        XCTAssertEqual(IssueRules.lane(issue("b", "canceled", nil)), .done)
        XCTAssertEqual(IssueRules.lane(issue("c", "progress", "agent")), .agents)
        XCTAssertEqual(IssueRules.lane(issue("d", "todo", nil)), .backlog)
        XCTAssertEqual(IssueRules.lane(issue("e", "backlog", "me")), .people)
        XCTAssertEqual(IssueRules.lane(issue("f", "review", "bob")), .people)
    }

    func testOrderInLanes() {
        let all = [issue("p1", "todo", "me", order: -1, at: 5), issue("p2", "todo", "me", due: "2026-12-09"), issue("p3", "todo", "me", due: "2026-12-08"),
                   issue("b1", "backlog", nil, order: -2, at: 1), issue("b2", "backlog", nil, order: -2, at: 9), issue("b3", "backlog", nil, order: 0, at: 99),
                   issue("d1", "done", "me", at: 1, doneAt: 10), issue("d2", "done", "me", at: 1, doneAt: 20)]
        XCTAssertEqual(IssueRules.inLane(.people, all, order: .due).map(\.id), ["p3", "p2", "p1"])
        // No priority and no due date: last updated first (web/issues.ts TIE_BREAKERS: priority, due date, last updated).
        XCTAssertEqual(IssueRules.inLane(.backlog, all).map(\.id), ["b3", "b2", "b1"])
        XCTAssertEqual(IssueRules.inLane(.done, all).map(\.id), ["d2", "d1"])
    }

    /// The same lane as web/issues.ts's test (server/issues.test.ts): every ordering.
    func testOrderings() {
        let lane = [issue("a", "todo", "me", order: 2, at: 10, due: "2026-12-20", priority: 3, text: "banana", updatedAt: 50),
                    issue("b", "todo", "me", order: 3, at: 30, priority: 1, text: "Apple", updatedAt: 20),
                    issue("c", "todo", "me", order: 1, at: 20, due: "2026-12-12", priority: 0, text: "cherry", updatedAt: 40)]
        let by = { (o: IssueRules.OrderBy) in IssueRules.inLane(.people, lane, order: o).map(\.id).joined() }
        XCTAssertEqual(by(.priority), "bac")
        XCTAssertEqual(IssueRules.inLane(.people, lane).map(\.id).joined(), "bac", "priority is the default")
        XCTAssertEqual(by(.manual), "cab")
        XCTAssertEqual(by(.due), "cab")
        XCTAssertEqual(by(.created), "bca")
        XCTAssertEqual(by(.updated), "acb")
        XCTAssertEqual(by(.title), "bac")
    }

    func testRecentDone() {
        let now = 100 * 86_400_000.0
        XCTAssertTrue(IssueRules.recentDone(issue("a", "done", nil, doneAt: now - 13 * 86_400_000), now: now))
        XCTAssertFalse(IssueRules.recentDone(issue("b", "done", nil, doneAt: now - 15 * 86_400_000), now: now))
    }

    func testMoveIntoYourLane() {
        let f = IssueRules.moveInto(.people, issue("a", "backlog", nil), me: "me")
        XCTAssertEqual(f["status"] as? String, "todo")
        XCTAssertEqual(f["assignee"] as? String, "me")
        let g = IssueRules.moveInto(.people, issue("b", "review", "bob"), me: "me")
        XCTAssertEqual(g["status"] as? String, "review")
        XCTAssertEqual(g["assignee"] as? String, "bob")
        XCTAssertTrue(IssueRules.moveInto(.backlog, issue("c", "todo", "me"), me: "me")["assignee"] is NSNull)
    }

    /// web/issues.cases.json: the Display rules (ordering, grouping, defaults, 14 days), shared with the web and Android.
    func testSharedDisplayCases() throws {
        let url = try XCTUnwrap(Bundle(for: IssueRulesTests.self).url(forResource: "issues.cases", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let rows = try XCTUnwrap(root["rows"] as? [[String: Any]]).map { r in
            Issue(id: r["n"] as! String, key: r["n"] as! String, text: r["text"] as! String, status: r["status"] as! String, priority: r["priority"] as! Int,
                  labels: r["labels"] as! [String], group: r["group"] as? String, assignee: r["assignee"] as? String, creator: "me", due: r["due"] as? String,
                  order: (r["order"] as! NSNumber).doubleValue, doneAt: nil, at: (r["at"] as! NSNumber).doubleValue, updatedAt: (r["updatedAt"] as! NSNumber).doubleValue)
        }
        for c in try XCTUnwrap(root["ordering"] as? [[String: Any]]) {
            let o = try XCTUnwrap(IssueRules.OrderBy(rawValue: c["order"] as! String))
            XCTAssertEqual(rows.sorted(by: IssueRules.sorter(o, desc: c["dir"] as? String == "desc")).map(\.id).joined(), c["expect"] as? String, "\(c)")
        }
        let x = try XCTUnwrap(root["ctx"] as? [String: Any])
        let ctx = IssueRules.GroupCtx(me: x["me"] as! String, people: x["people"] as! [String], groups: x["groups"] as! [String], labels: x["labels"] as! [String])
        let cmp = IssueRules.sorter(try XCTUnwrap(IssueRules.OrderBy(rawValue: root["groupingOrder"] as! String)))
        for c in try XCTUnwrap(root["grouping"] as? [[String: Any]]) {
            let by = try XCTUnwrap(IssueRules.GroupBy(rawValue: c["by"] as! String))
            let got = IssueRules.groupIssues(rows, by, ctx, cmp, empty: c["empty"] as? Bool ?? false)
                .map { "\($0.key == IssueRules.noLabel ? "-" : $0.key):\($0.items.map(\.id).joined())" }
            XCTAssertEqual(got, c["expect"] as? [String], "\(c)")
        }
        let d = try XCTUnwrap(root["defaults"] as? [String: Any])
        XCTAssertEqual(IssueRules.GroupBy.defaultFor(board: false).rawValue, d["list"] as? String)
        XCTAssertEqual(IssueRules.GroupBy.defaultFor(board: true).rawValue, d["board"] as? String)
        XCTAssertEqual(IssueRules.GroupBy.forLayout(board: true).contains(.none), d["boardHasNone"] as? Bool)
        let r = try XCTUnwrap(root["recent"] as? [String: Any])
        let now = (r["now"] as! NSNumber).doubleValue
        for c in try XCTUnwrap(r["cases"] as? [[String: Any]]) {
            let i = issue("x", c["status"] as! String, nil, doneAt: now - (c["doneAgoDays"] as! NSNumber).doubleValue * 86_400_000)
            XCTAssertEqual(IssueRules.recentEnough(i, now: now), c["shown"] as? Bool, "\(c)")
        }
    }
}
