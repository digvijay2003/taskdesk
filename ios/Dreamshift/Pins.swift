import Foundation

/// Pinned tasks, each person's own: web/pins.ts written again here. Every case of web/pins.cases.json runs in
/// PinsTests (and on the web and Android): change them together. The list shows the viewer's pins in a Pinned group
/// on top of every view but Archive, oldest pin first, and leaves them out below.
enum Pins {
    /// When `who` pinned the task (0: not). The older one-for-all `pinned` counts as the owner's pin (single-user: "").
    /// COMPAT-UNTIL 2027-07-12: the `pinned` part, for older servers with one pin for all
    static func at(_ t: TaskItem, _ who: String) -> Double {
        if let own = t.pins?[who], own > 0 { return own }
        if let old = t.pinned, old > 0, (t.owner ?? "") == who { return old }
        return 0
    }

    /// In `who`'s Pinned group (an archived task goes back to Archive, its pin kept for unarchive).
    static func isPinned(_ t: TaskItem, _ who: String) -> Bool { at(t, who) > 0 && t.status != "archived" }

    /// The task's pins after `who` pins (`on`) or unpins it at `now`; the older `pinned` moves to the owner first.
    static func after(_ t: TaskItem, _ who: String, on: Bool, now: Double) -> [String: Double] {
        var pins = t.pins ?? [:]
        let owner = t.owner ?? ""
        if let old = t.pinned, old > 0, (pins[owner] ?? 0) == 0 { pins[owner] = old }
        if on { pins[who] = (pins[who] ?? 0) > 0 ? pins[who] : now } else { pins[who] = nil }
        return pins
    }

    /// `who`'s Pinned group from `all`, oldest pin first.
    static func group(_ all: [TaskItem], _ who: String) -> [TaskItem] {
        all.filter { isPinned($0, who) }.sorted { at($0, who) < at($1, who) }
    }
}
