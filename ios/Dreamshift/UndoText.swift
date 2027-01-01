import Foundation

/// Texts of the toast's Undo steps, as the web's (web/undo.ts quote, shared/text/clip.ts clip): every toast that names a
/// chat, a vault or a to-do quotes it the same way. The `clip` cases of web/undo.cases.json run in NewChatUndoTests.
enum UndoText {
    /// A short quote of a title for the toast (web/undo.ts quote): “Fix the login page”.
    static func quote(_ s: String?, max: Int = 40) -> String {
        let t = (s ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ")
        if t.isEmpty { return "it" } // i18n-ignore: as the web's quote
        return t.utf16.count > max ? "“\(clip(t, max - 1))…”" : "“\(t)”"
    }

    /// The first `max` UTF-16 units, never half an emoji: the web's clip (shared/text/clip.ts) and Android's
    /// UndoText.clip, the `clip` cases of web/undo.cases.json.
    static func clip(_ s: String, _ max: Int) -> String {
        let u = Array(s.utf16)
        guard u.count > max else { return s }
        let n = max > 0 && UTF16.isLeadSurrogate(u[max - 1]) ? max - 1 : max
        return String(decoding: u[..<n], as: UTF16.self)
    }
}
