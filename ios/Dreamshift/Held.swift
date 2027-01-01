import Foundation

/// A shared chat runs as its owner: a teammate's action waits on a card for the owner's OK (server/teammatemsg.ts
/// holdRequest), and the server answers it with `held: true` and the text to show. The one rule every app reads every
/// answer of a change with (web/held.ts, Held.kt; cases web/held.cases.json, HeldTests): the text, or nil.
/// API.exchange reads it and the toast shows it instead of the caller's "Sent" (the server writes it in the app's language).
enum Held {
    static func text(_ answer: Any?) -> String? {
        guard let a = answer as? [String: Any], a["held"] as? Bool == true, let t = a["text"] as? String, !t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return t
    }

    static func text(data: Data) -> String? { text(try? JSONSerialization.jsonObject(with: data)) }

    /// The text as the toast, instead of the caller's "Sent" (API.exchange, API.stackAction).
    @MainActor static func show(_ text: String) { Store.live?.show(text, undo: nil, reopen: nil, icon: "hand.raised") }

    /// A call that expects a chat or a card back got a held answer: nothing to open or decide yet, no failure to show.
    struct Waits: Error {}
}
