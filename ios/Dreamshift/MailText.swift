import Foundation

/// Mail text as a person reads it, the web's `readable` (web/inbox-rules.ts, kit/lib/mailtext.mjs): character references
/// decoded (every HTML name, from MailEntities: the same table, written by scripts/gen-contracts.ts), invisible filler
/// (mail preheaders) gone, no runs of blank lines or layout indentation. The Inbox shows messages, summaries and list
/// rows through it. MailTextTests runs every case of web/mailtext.cases.json, the same cases the web and Android run.
/// It reads UTF-16 units as the web does: a joiner inside an emoji sequence sits between two units, never at a grapheme's edge.
enum MailText {
    static func readable(_ t: String) -> String { tidyText(decodeEntities(t)) }

    /// One line of a message for a list row: the web's `previewText` without Slack's emoji names, cut to `max` UTF-16
    /// units as the web cuts it, never through an emoji (a high surrogate left at the end goes).
    static func preview(_ t: String, max: Int = 200) -> String {
        var out: [UInt16] = []
        var gap = false
        for c in readable(t).utf16 {
            if isSpace(c) { gap = true; continue }
            if gap { out.append(space); gap = false }
            out.append(c)
        }
        if out.count > max {
            out.removeLast(out.count - max)
            if let c = out.last, c >= 0xD800, c <= 0xDBFF { out.removeLast() }
        }
        return String(decoding: out, as: UTF16.self)
    }

    /// Character references (named, decimal, hex) to their characters. An unknown name stays as it is, so does a code
    /// point that is no character (0, a surrogate, past U+10FFFF). Names are case-sensitive; only an all-caps name
    /// (&AMP;) reads as its lowercase one.
    static func decodeEntities(_ t: String) -> String {
        let s = Array(t.utf16)
        guard s.contains(amp) else { return t }
        var out: [UInt16] = []
        out.reserveCapacity(s.count)
        var i = 0
        while i < s.count {
            if s[i] == amp, let ref = reference(s, at: i) {
                out.append(contentsOf: ref.text)
                i = ref.end
            } else {
                out.append(s[i])
                i += 1
            }
        }
        return String(decoding: out, as: UTF16.self)
    }

    /// No invisible filler, one space for a run of spaces, tabs and no-break spaces, each line trimmed, at most one
    /// blank line in a row. A ZWNJ/ZWJ between two real characters is text (emoji sequences, Persian words).
    static func tidyText(_ t: String) -> String {
        let s = Array(t.utf16)
        func real(_ i: Int) -> Bool { i >= 0 && i < s.count && !isSpace(s[i]) && !isFiller(s[i]) }
        var lines: [[UInt16]] = [[]]
        var run = false
        for (i, c) in s.enumerated() {
            if isFiller(c) && !((c == 0x200C || c == 0x200D) && real(i - 1) && real(i + 1)) { continue }
            if c == 0x00A0 || c == 0x09 || c == space {
                if !run { lines[lines.count - 1].append(space) }
                run = true
                continue
            }
            run = false
            if c == 0x0A {
                if lines[lines.count - 1].last == 0x0D { lines[lines.count - 1].removeLast() }
                lines.append([])
            } else {
                lines[lines.count - 1].append(c)
            }
        }
        var out: [UInt16] = []
        var blanks = 0
        for (n, line) in lines.enumerated() {
            let l = trimmed(line)
            if n > 0 {
                if l.isEmpty { blanks += 1 } else { blanks = 0 }
                if blanks < 2 { out.append(0x0A) }
            }
            out.append(contentsOf: l)
        }
        return String(decoding: trimmed(out), as: UTF16.self)
    }

    private static let amp: UInt16 = 0x26
    private static let space: UInt16 = 0x20

    /// The reference that starts at `i` (an "&"): where it ends and its text, or nil when it is none or stays as written.
    private static func reference(_ s: [UInt16], at i: Int) -> (end: Int, text: [UInt16])? {
        var k = i + 1
        if k < s.count && s[k] == 0x23 {
            k += 1
            let hex = k < s.count && (s[k] == 0x78 || s[k] == 0x58)
            if hex { k += 1 }
            let start = k
            var n = 0
            while k < s.count, let d = digit(s[k], hex: hex) {
                n = min(n * (hex ? 16 : 10) + d, 0x110000)
                k += 1
            }
            guard k > start, k < s.count, s[k] == 0x3B, n > 0, let u = Unicode.Scalar(UInt32(n)) else { return nil }
            return (k + 1, Array(String(Character(u)).utf16))
        }
        let start = k
        while k < s.count, isLetter(s[k]) { k += 1 }
        guard k > start else { return nil }
        while k < s.count, s[k] >= 0x30, s[k] <= 0x39 { k += 1 }
        guard k < s.count, s[k] == 0x3B else { return nil }
        let name = String(decoding: s[start..<k], as: UTF16.self)
        let text = MailEntities.named[name] ?? (name == name.uppercased() ? MailEntities.named[name.lowercased()] : nil)
        return text.map { (k + 1, Array($0.utf16)) }
    }

    private static func digit(_ c: UInt16, hex: Bool) -> Int? {
        if c >= 0x30 && c <= 0x39 { return Int(c - 0x30) }
        guard hex else { return nil }
        if c >= 0x61 && c <= 0x66 { return Int(c - 0x61 + 10) }
        if c >= 0x41 && c <= 0x46 { return Int(c - 0x41 + 10) }
        return nil
    }

    private static func isLetter(_ c: UInt16) -> Bool { (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) }

    /// Invisible characters mail layouts pad with: zero-width ones, the soft hyphen, the BOM, word joiners, …
    private static func isFiller(_ c: UInt16) -> Bool {
        (c >= 0x200B && c <= 0x200F) || c == 0x00AD || c == 0xFEFF || c == 0x034F || (c >= 0x2060 && c <= 0x2064) || c == 0x180E
    }

    /// The web's whitespace (JavaScript's \s and trim): spaces, line ends and Unicode's space separators.
    private static func isSpace(_ c: UInt16) -> Bool {
        switch c {
        case 0x09...0x0D, 0x20, 0x00A0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: return true
        default: return false
        }
    }

    private static func trimmed(_ a: [UInt16]) -> [UInt16] {
        guard let first = a.firstIndex(where: { !isSpace($0) }), let last = a.lastIndex(where: { !isSpace($0) }) else { return [] }
        return Array(a[first...last])
    }
}
