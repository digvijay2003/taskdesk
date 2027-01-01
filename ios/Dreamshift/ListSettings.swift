import Foundation

/// The person's own settings (GET /api/settings/personal, Settings › Tasks and replies and Optional features) as the
/// phone applies them, the same as the web's App.tsx. Pure and tested (ListSettingsTests); the Store reads them.
enum ListSettings {
    /// "Sort by urgency" (`smartOrder`, server/rank.ts): the tasks the server ranked first, by rank (1 = most important);
    /// the others keep their order (a stable sort). The web's `rankFirst` (web/priority.ts). The server sets `rank` only
    /// while the switch is on and clears it when it goes off, so this needs no switch of its own.
    static func rankFirst(_ list: [TaskItem]) -> [TaskItem] {
        guard list.contains(where: { $0.rank != nil }) else { return list }
        return list.enumerated()
            .sorted { a, b in
                let ra = a.element.rank ?? Int.max, rb = b.element.rank ?? Int.max
                return ra == rb ? a.offset < b.offset : ra < rb
            }
            .map(\.element)
    }

    /// "Only my tasks" (`onlyMine`): always Mine, whatever was picked (web: `who = onlyMine ? "mine" : whoPick`).
    static func who(pick: Store.Who, onlyMine: Bool) -> Store.Who { onlyMine ? .mine : pick }

    /// The Mine / Everyone switch shows only on a shared server and while "Only my tasks" is off
    /// (web: `showWho={mp && !onlyMine}`).
    static func showsWho(multiplayer: Bool, onlyMine: Bool) -> Bool { multiplayer && !onlyMine }

    /// Optional features › Developer (web/features.ts `featureOn`): the person's own switch, else on once a task ran in a
    /// git folder (`gitSeen`). Folders, the model and places on New task, Compact, the task's folder and "Runs on", and
    /// "Compact long chats at". Not loaded yet, or a server from before the switch (it sends neither field): on, as before.
    // COMPAT-UNTIL 2027-07-12: servers before the developer switches (neither field sent)
    static func developer(_ p: PersonalSettings?) -> Bool {
        guard let p, p.features != nil || p.gitSeen != nil else { return true }
        return p.features?["developer"] ?? (p.gitSeen == true)
    }
}
