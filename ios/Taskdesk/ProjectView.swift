import SwiftUI

/// A project's page (the desktop's web/ProjectPage.tsx): its default working folder and shared instructions (read only;
/// changing a project stays on the computer), its chats (active, then archived, each newest first: Projects.chatSplit)
/// and New task in it. Opened from a project's head in the task list. A tap on a chat opens it like the list does.
struct ProjectView: View {
    let project: ProjectsInfo.Project
    let open: (TaskItem) -> Void
    let newTask: () -> Void
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    /// The server's answer (GET /api/tasks?project=), with the archived chats; nil while it loads.
    @State private var loaded: [TaskItem]?
    @State private var failed = false

    /// Live rows win over the loaded ones (titles and states move on while the page is open); a chat moved out of the
    /// project since leaves.
    private var split: (active: [TaskItem], archived: [TaskItem]) {
        let info = store.projects
        let chats = (loaded ?? []).filter { t in
            guard let info else { return true }
            return Projects.projectOf(info, id: t.id, sideOf: t.sideOf) == project.id
        }.map { store.task($0.id) ?? $0 }
        return Projects.chatSplit(chats)
    }

    var body: some View {
        let s = split
        NavigationStack {
            List {
                if let cwd = project.cwd, !cwd.isEmpty {
                    Section(tr("Default working folder")) {
                        Label(cwd, systemImage: "folder").font(.subheadline).foregroundStyle(Palette.inkMuted).textSelection(.enabled)
                    }
                }
                if let text = project.instructions?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                    Section(tr("Project instructions")) {
                        Text(text).font(.subheadline).foregroundStyle(Palette.ink).textSelection(.enabled)
                    }
                }
                if failed {
                    Text(tr("Could not load project chats.")).font(.subheadline).foregroundStyle(.red)
                        .listRowBackground(Color.clear)
                }
                Section {
                    ForEach(s.active) { t in row(t) }
                    if s.active.isEmpty {
                        if loaded == nil && !failed {
                            HStack { Spacer(); ProgressView(); Spacer() }.listRowBackground(Color.clear)
                        } else if loaded != nil {
                            Text(tr("No chats in this project yet.")).font(.subheadline).foregroundStyle(Palette.inkFaint)
                                .frame(maxWidth: .infinity).padding(.vertical, 8)
                        }
                    }
                } header: { Text(tr("Chats")) }
                if !s.archived.isEmpty {
                    Section { ForEach(s.archived) { t in row(t) } } header: { Text(tr("Archived")) }
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(Palette.bg)
            .refreshable { await load() }
            .navigationTitle(project.name)
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("Done")) { dismiss() }.keyboardShortcut(.cancelAction)
                }
                ToolbarItem(placement: .primaryAction) {
                    Button { newTask() } label: { Label(tr("New task in {project}", ["project": project.name]), systemImage: "square.and.pencil") }
                        .keyboardShortcut("n")
                }
            }
            .task { await load() }
        }
    }

    private func row(_ t: TaskItem) -> some View {
        Button { open(t) } label: {
            TaskRow(task: t, owner: store.rowOwner(t), unread: store.isUnread(t)).equatable()
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(Palette.surface)
        .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 14))
    }

    private func load() async {
        guard let api = store.api else { return }
        do {
            let list = try await api.projectTasks(project.id)
            loaded = list
            failed = false
        } catch is CancellationError {
        } catch {
            failed = true
        }
    }
}
