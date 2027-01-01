import Foundation

/// New tasks that did not start, waiting for New task (web/newdraft.ts). A start can fail long after the next New task
/// opened: the failed text joins this list and never replaces the text being typed. Pure, tested.
struct WaitingDraft: Equatable {
    /// The text for the box. After an Undo of a new chat it ends with the chat's files (Attachments' list, the message
    /// as it was sent): New task puts them back into its files (AttachmentDraft.restore) and keeps only the words.
    var text: String
    /// The id of the task that did not start: the same text sent again keeps it (and so its Idempotency-Key, #984).
    var id: String
    var projectId: String?
    var error: String?
    /// The folder and the place (computer) picked for it, as the web's draft keeps them; nil: the defaults.
    var folder: String? = nil
    var place: String? = nil

    /// What an empty New task opens with: the first draft of that project (any draft without one), taken off the list.
    static func take(_ list: inout [WaitingDraft], project: String?) -> WaitingDraft? {
        guard let i = list.firstIndex(where: { project == nil || $0.projectId == project }) else { return nil }
        return list.remove(at: i)
    }

    /// New chat closed without Start (Cancel, a swipe down) after it took this draft: what waits again, first in the list
    /// (#3123). One rule on every app, web/draftback.cases.json (web backDraft, Android NewTaskRules.back): a blank box
    /// keeps nothing; else the words, the folder picked (not Automatic, none while Developer is off or incognito), the
    /// place picked (never the one New chat worked out, none incognito), never the failed start's error. Changed words
    /// get `newId`: the old id is the old words', and the same id with other words would be a different request (#984).
    func back(text: String, folder: String?, place: String?, incognito: Bool, developer: Bool, newId: String) -> WaitingDraft? {
        let ws = CharacterSet.whitespacesAndNewlines
        let t = text.trimmingCharacters(in: ws)
        if t.isEmpty { return nil }
        let keptFolder = incognito || !developer ? nil : folder.flatMap { f -> String? in f.isEmpty || f == "auto" ? nil : f }
        let keptPlace = incognito ? nil : place.flatMap { p -> String? in p.isEmpty ? nil : p }
        return WaitingDraft(text: t, id: t == self.text.trimmingCharacters(in: ws) ? id : newId, projectId: projectId, error: nil,
                            folder: keptFolder, place: keptPlace)
    }

    /// New task takes this draft: its files (the list at the end of `text`) go back into `files`, the words into the box.
    @MainActor func open(into files: AttachmentDraft, api: API?) -> String { files.restore(text, api: api) }

    /// New task closed without Start after it took this draft: what waits again, with the words in the box and the
    /// files uploaded in it (a draft that Undo of a new chat gave back keeps its files).
    @MainActor func back(words: String, files: AttachmentDraft, folder: String?, place: String?, incognito: Bool, developer: Bool,
                         newId: String) -> WaitingDraft? {
        back(text: files.compose(words), folder: folder, place: place, incognito: incognito, developer: developer, newId: newId)
    }
}

/// Where a New chat runs: the draft's place, else the last chat's, while it is in the list; while the list is not loaded
/// (or empty) the draft's own; else the default place, else the first. nil: none (the server's default). One rule on
/// every app: web/draftplace.cases.json (web/newdraft.ts draftPlace, Android NewTaskRules.place). Pure, tested.
enum DraftPlace {
    /// The place of the last chat started here (web: `last-place`), written on Start.
    static let lastKey = "lastPlace"

    static func pick(_ picked: String?, last: String?, places: [(id: String, isDefault: Bool)]) -> String? {
        if places.isEmpty { return picked }
        if let want = picked ?? last, places.contains(where: { $0.id == want }) { return want }
        return places.first { $0.isDefault }?.id ?? places[0].id
    }

    /// The place a start keeps when it comes back under New chat (Undo, a failed start): the one it started on,
    /// incognito none. The reopened draft holds it as its own pick. web/draftplace.cases.json `undo` (web undoPlace).
    static func undo(_ place: String, incognito: Bool) -> String? { incognito || place.isEmpty ? nil : place }
}
