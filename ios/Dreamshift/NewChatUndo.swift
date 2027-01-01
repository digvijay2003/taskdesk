import Foundation

/// Undo of a chat just made, like the web's Z (web/undo.ts undoNewChat): a new chat, a fork, a hired Bot, a to-do handed
/// to an agent, the agent that frees up the computer and the chat that connects a connector say so in the toast, with
/// Undo (`Store.newChatMade`). Undo deletes the chat only while it has no work in it yet (`wentOn`, the web's
/// chatWentOn, on the service's copy of the chat); else it keeps it and says so. Every case of web/undo.cases.json runs
/// in NewChatUndoTests and Android's NewChatUndoTest. Change them together.
enum NewChatUndo {
    /// A forked chat's first line (shared/items/noteitem.ts FORKED_FROM): the server sets it as the line's labelKey.
    static let forkedFrom = "Forked from “{title}” before “{text}”." // i18n-ignore: a key the server sets, not text
    private static let work: Set<String> = ["assistant", "fold", "ask", "done", "stack"]

    /// One line of the chat as the rule reads it (the phone listener leaves rewound lines out, so `hidden` is for the cases).
    struct Line: Equatable {
        var kind: String
        var hidden = false
        var labelKey: String?
    }

    /// Whether the chat already has an answer, a card, a fold or a second message, so deleting it would lose work.
    /// In a fork only what comes after its last "Forked from" line counts: any message sent there is new work.
    static func wentOn(_ chat: [Line]) -> Bool {
        let fork = chat.lastIndex { !$0.hidden && $0.kind == "status" && $0.labelKey == forkedFrom }
        let maxUsers = fork == nil ? 1 : 0
        var users = 0
        for e in chat[(fork.map { $0 + 1 } ?? 0)...] where !e.hidden {
            if work.contains(e.kind) { return true }
            if e.kind == "user" { users += 1; if users > maxUsers { return true } }
        }
        return false
    }

    static func wentOn(_ chat: [ChatEvent]) -> Bool {
        wentOn(chat.map { Line(kind: $0.kind, labelKey: $0.labelKey) })
    }
}
