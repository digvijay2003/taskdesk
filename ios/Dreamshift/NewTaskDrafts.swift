import Foundation

/// New tasks that did not start, waiting for New task (web/newdraft.ts). A start can fail long after the next New task
/// opened: the failed text joins this list and never replaces the text being typed. Pure, tested.
struct WaitingDraft: Equatable {
    var text: String
    /// The id of the task that did not start: the same text sent again keeps it (and so its Idempotency-Key, #984).
    var id: String
    var projectId: String?
    var error: String?

    /// What an empty New task opens with: the first draft of that project (any draft without one), taken off the list.
    static func take(_ list: inout [WaitingDraft], project: String?) -> WaitingDraft? {
        guard let i = list.firstIndex(where: { project == nil || $0.projectId == project }) else { return nil }
        return list.remove(at: i)
    }

    /// New task closed without Start (Cancel, a swipe down) after it took this draft: what waits again, first in the
    /// list, with the text the box holds now (#3123). A cleared box drops it. Changed text gets `newId`: the old id is
    /// the old text's, and the same id with another text would be a different request (#984).
    func back(text: String, newId: String) -> WaitingDraft? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return nil }
        return WaitingDraft(text: t, id: t == self.text ? id : newId, projectId: projectId, error: error)
    }
}
