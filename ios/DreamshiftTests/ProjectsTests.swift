import XCTest
@testable import Dreamshift

/// Projects: every case of web/projects.cases.json, the same cases web/projects.test.ts and Android's ProjectsTest run.
final class ProjectsTests: XCTestCase {
    struct File: Decodable { var sections: [SectionCase]; var split: [SplitCase] }
    struct Chat: Decodable { var id: String; var sideOf: String? }
    struct Expect: Decodable { var projectId: String?; var name: String?; var count: Int; var ids: [String] }
    struct SectionCase: Decodable { var name: String; var chats: [Chat]; var info: ProjectsInfo?; var folded: [String]; var showEmpty: Bool; var expect: [Expect] }
    struct SplitChat: Decodable { var id: String; var status: String; var updatedAt: Double }
    struct SplitExpect: Decodable { var active: [String]; var archived: [String] }
    struct SplitCase: Decodable { var name: String; var chats: [SplitChat]; var expect: SplitExpect }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ProjectsTests.self).url(forResource: "projects.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(file.sections.count, 5)
        for c in file.sections {
            let got = Projects.sections(c.chats.map { (id: $0.id, sideOf: $0.sideOf) }, c.info, folded: c.folded, showEmpty: c.showEmpty)
            XCTAssertEqual(got, c.expect.map { ProjectSection(projectId: $0.projectId, name: $0.name, count: $0.count, ids: $0.ids) }, c.name)
        }
        XCTAssertGreaterThan(file.split.count, 1)
        for c in file.split {
            let tasks = c.chats.map { TaskItem(id: $0.id, title: $0.id, cwd: "/", status: $0.status, busy: false, pending: nil, updatedAt: $0.updatedAt) }
            let got = Projects.chatSplit(tasks)
            XCTAssertEqual(got.active.map(\.id), c.expect.active, c.name)
            XCTAssertEqual(got.archived.map(\.id), c.expect.archived, c.name)
        }
    }

    /// The task list's own rows: a side chat goes with its main chat (TaskItem.sideOf from the list).
    func testTaskItems() throws {
        let info = ProjectsInfo(sort: "folders", projects: [.init(id: "p1", name: "Launch")], taskProjects: ["main": "p1"])
        var side = TaskItem(id: "side", title: "s", cwd: "/", status: "input", busy: false, pending: nil, updatedAt: 1)
        side.sideOf = "main"
        let main = TaskItem(id: "main", title: "m", cwd: "/", status: "input", busy: false, pending: nil, updatedAt: 2)
        XCTAssertEqual(Projects.sections([main, side], info, folded: [], showEmpty: false),
                       [ProjectSection(projectId: "p1", name: "Launch", count: 2, ids: ["main", "side"])])
    }

    /// A server without /api/projects answers 404 (the demo without `-demoProjects` too): no projects, no error.
    func testOlderServerWithoutTheRouteHasNoProjects() async throws {
        UserDefaults.standard.removeObject(forKey: "demoProjects")
        defer { UserDefaults.standard.removeObject(forKey: "demoProjects"); Demo.reset() }
        Demo.reset()
        let none = try await API(pairing: Demo.pairing).projects()
        XCTAssertNil(none)
        UserDefaults.standard.set(true, forKey: "demoProjects")
        Demo.reset()
        let some = try await API(pairing: Demo.pairing).projects()
        XCTAssertEqual(some?.projects.isEmpty, false)
    }
}
