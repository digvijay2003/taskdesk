import XCTest
@testable import Dreamshift

/// The chat's type scale: Markdown headings keep their level (h1 and h2 a little larger than the body, h3 to h6 body
/// size), and an orchestrator note is one short label like the web's (web/stepnote.ts ORCH_KEYS, for an older server's event).
final class ChatTypeTests: XCTestCase {
    private func headings(_ text: String) -> [(String, Int)] {
        Markdown.parse(text).compactMap { b in if case let .heading(t, l) = b { return (t, l) } else { return nil } }
    }

    func testHeadingLevels() {
        let h = headings("# One\n\n## Two\n\n### Three\n\n###### Six ##\n\n####### not a heading")
        XCTAssertEqual(h.map(\.0), ["One", "Two", "Three", "Six"])
        XCTAssertEqual(h.map(\.1), [1, 2, 3, 6])
    }

    func testHashWithoutSpaceIsNoHeading() {
        XCTAssertTrue(headings("#tag and text").isEmpty)
    }

    func testNestedListLevels() {
        func levels(_ text: String) -> [Int] {
            Markdown.parse(text).flatMap { b in if case let .list(items) = b { return items.map(\.level) } else { return [Int]() } }
        }
        // Two spaces, as agents mostly write it: every sub-point stays under its point.
        XCTAssertEqual(levels("- a\n  - b\n  - c\n  - d\n- e\n  - f\n  - g"), [0, 1, 1, 1, 0, 1, 1])
        XCTAssertEqual(levels("- a\n  - b\n    - c\n    - d\n  - e\n- f"), [0, 1, 2, 2, 1, 0])
        XCTAssertEqual(levels("1. a\n   - b\n   - c\n2. d\n   - e"), [0, 1, 1, 0, 1])
        XCTAssertEqual(levels("- a\n    - b\n        - c\n        - d\n    - e\n- f"), [0, 1, 2, 2, 1, 0])
    }

    func testOrchestratorLabelsAreShort() {
        XCTAssertEqual(ToolSteps.orchestratorKey("continue"), "Orchestrator: went on")
        XCTAssertEqual(ToolSteps.orchestratorKey("answer"), "Orchestrator answered for you")
        XCTAssertEqual(ToolSteps.orchestratorKey("escalate"), "Orchestrator: needs you")
        XCTAssertEqual(ToolSteps.orchestratorKey(nil), "Orchestrator: needs you")
    }
}
