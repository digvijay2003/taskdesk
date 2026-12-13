import Foundation

// Projects on the phone (the desktop sidebar's own folders, docs in .claude/rules/projects.md): how the task list falls
// into the person's projects, and a project page's chats. Pure. A port of web/projects.ts; ProjectsTests runs every case
// of web/projects.cases.json, as the web (web/projects.test.ts) and Android (ProjectsTest) do: change them together.

/// What the phone knows of the person's projects (GET /api/projects, read only; changing them stays on the computer).
struct ProjectsInfo: Codable, Equatable {
    /// How the person sorts the list: "list", "groups" or "folders" (by projects).
    var sort: String
    var projects: [Project]
    /// Which chat is in which project (chat id → project id).
    var taskProjects: [String: String]

    struct Project: Codable, Equatable, Identifiable {
        var id: String
        var name: String
        /// The default working folder of a new task in the project.
        var cwd: String?
        /// Shared instructions every chat of the project reads.
        var instructions: String?
        var icon: String?
        var color: String?
    }

    func project(_ id: String?) -> Project? { id.flatMap { id in projects.first { $0.id == id } } }
}

/// One section of a list: a project (with `projectId`) or the chats in none (`projectId` nil). `ids` is empty while a
/// project is folded; `count` is always all of its chats in this list. A list with no projects is one section without a
/// name.
struct ProjectSection: Equatable {
    var projectId: String?
    var name: String?
    var count: Int
    var ids: [String]
}

enum Projects {
    /// The heading of the chats in no project (shown through tr()).
    static let noProject = "No project"

    /// The project a chat is in: its own, else its main chat's (a side chat).
    static func projectOf(_ info: ProjectsInfo, id: String, sideOf: String?) -> String? {
        let p = info.taskProjects[id] ?? sideOf.flatMap { info.taskProjects[$0] }
        guard let p, info.projects.contains(where: { $0.id == p }) else { return nil }
        return p
    }

    /// Whether the list shows projects: the person sorts by projects and has at least one (the desktop's own rule).
    static func shows(_ info: ProjectsInfo?) -> Bool {
        guard let info else { return false }
        return info.sort == "folders" && !info.projects.isEmpty
    }

    /// The list (in its own order) in sections: the projects in the person's order, then the chats in none. A project
    /// without chats here shows only with `showEmpty` (the Active list, so its New task stays in reach).
    static func sections(_ chats: [(id: String, sideOf: String?)], _ info: ProjectsInfo?, folded: [String], showEmpty: Bool) -> [ProjectSection] {
        guard let info, shows(info) else { return [ProjectSection(projectId: nil, name: nil, count: chats.count, ids: chats.map(\.id))] }
        var byProject: [String: [String]] = [:]
        var rest: [String] = []
        for c in chats {
            if let p = projectOf(info, id: c.id, sideOf: c.sideOf) { byProject[p, default: []].append(c.id) } else { rest.append(c.id) }
        }
        var out: [ProjectSection] = []
        for p in info.projects {
            let ids = byProject[p.id] ?? []
            if ids.isEmpty && !showEmpty { continue }
            out.append(ProjectSection(projectId: p.id, name: p.name, count: ids.count, ids: folded.contains(p.id) ? [] : ids))
        }
        if !rest.isEmpty { out.append(ProjectSection(projectId: nil, name: noProject, count: rest.count, ids: rest)) }
        return out
    }

    /// The task list's rows in sections.
    static func sections(_ tasks: [TaskItem], _ info: ProjectsInfo?, folded: [String], showEmpty: Bool) -> [ProjectSection] {
        sections(tasks.map { (id: $0.id, sideOf: $0.sideOf) }, info, folded: folded, showEmpty: showEmpty)
    }

    /// A project page: its active chats, then the archived ones, each newest first.
    static func chatSplit(_ chats: [TaskItem]) -> (active: [TaskItem], archived: [TaskItem]) {
        // A stable sort (the web's Array.sort is stable): ties keep the server's order.
        let newest = chats.enumerated().sorted { a, b in
            a.element.updatedAt != b.element.updatedAt ? a.element.updatedAt > b.element.updatedAt : a.offset < b.offset
        }.map(\.element)
        return (newest.filter { $0.status != "archived" }, newest.filter { $0.status == "archived" })
    }
}
