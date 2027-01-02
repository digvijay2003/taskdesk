import Foundation

/// Card parts: how a card's markdown turns into controls (web/cardparts.ts): a paragraph or list item that is only one
/// link is a link row with Open, a numbered list is steps, a quote that starts with [!WARNING] (NOTE, TIP, IMPORTANT,
/// CAUTION) is a callout, any other quote a text with Copy, a table key facts; `fields` is a small form.
/// The same rules as the web and Android: all three run the cases of web/cardparts.cases.json.
enum CardParts {
    struct LinkLine: Equatable { var url: String; var label: String }

    // A bare link ends where every link finder ends it (UrlFind, web/urlfind.ts): only a link when nothing is cut off.
    private static let urlIn = UrlFind.char(#"<>`()\[\]"#)
    private static let bare = try! NSRegularExpression(pattern: #"^(https?://(?:"# + urlIn + #"|\("# + urlIn + #"*\)|\["# + urlIn + #"*\]){1,2000})$"#)
    private static let angle = try! NSRegularExpression(pattern: "^<(https?://[^\\s<>`]{1,2000})>$")
    private static let mdLink = try! NSRegularExpression(pattern: "^\\[([^\\]\\n`]{1,160})\\]\\((https?://(?:[^\\s<>`()]|\\([^\\s<>`()]*\\)){1,2000})\\)$")
    private static let alert = try! NSRegularExpression(pattern: "^\\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\\][ \\t]*(?:\\n|$)", options: [.caseInsensitive])

    private static func groups(_ re: NSRegularExpression, _ s: String) -> [String]? {
        let ns = s as NSString
        guard let m = re.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return (0..<m.numberOfRanges).map { m.range(at: $0).location == NSNotFound ? "" : ns.substring(with: m.range(at: $0)) }
    }

    /// The link row of one paragraph or list item's markdown (only one link, nothing else), or nil.
    static func linkLine(_ src: String) -> LinkLine? {
        let s = src.trimmingCharacters(in: .whitespacesAndNewlines)
        if let g = groups(bare, s), UrlFind.end(g[1]) == g[1] { return LinkLine(url: g[1], label: "") }
        if let g = groups(angle, s) { return LinkLine(url: g[1], label: "") }
        if let g = groups(mdLink, s) {
            let label = g[1].trimmingCharacters(in: .whitespaces)
            return LinkLine(url: g[2], label: label == g[2] ? "" : label)
        }
        return nil
    }

    /// Host and path under a link row's label, without "www." and the query.
    static func linkPlace(_ url: String) -> String {
        guard let u = URL(string: url), let host = u.host else { return url }
        var path = u.path
        if path == "/" { path = "" } else if path.hasSuffix("/") { path.removeLast() }
        return (host.hasPrefix("www.") ? String(host.dropFirst(4)) : host) + path
    }

    /// Second-level labels that are part of a country's suffix (co.uk, com.au, ac.jp), not a site's name; the same
    /// list as the web and Android. A short name alone is not enough: web.de, gmx.de and x.ai are sites.
    static let suffixSecond: Set<String> = ["ac", "co", "com", "edu", "gob", "gov", "ltd", "mil", "ne", "net", "nhs", "or", "org", "plc", "sch"]

    /// The site's own name: "stripe" for dashboard.stripe.com, "bbc" for www.bbc.co.uk, "gmx" for mail.gmx.de.
    static func siteOf(_ url: String) -> String {
        guard let h = URL(string: url)?.host else { return "" }
        let host = h.hasPrefix("www.") ? String(h.dropFirst(4)) : h
        let parts = host.split(separator: ".").map(String.init)
        guard parts.count >= 2, Int(parts[parts.count - 1]) == nil else { return host }
        let i = parts.count >= 3 && suffixSecond.contains(parts[parts.count - 2]) && parts[parts.count - 1].count == 2 ? parts.count - 3 : parts.count - 2
        return parts[i]
    }

    /// The label a link row shows: the link's own, else the site's name ("Stripe").
    static func rowLabel(_ line: LinkLine) -> String {
        if !line.label.isEmpty { return line.label }
        let site = siteOf(line.url)
        guard let f = site.first, f.isLetter, !site.contains(".") else { return site.isEmpty ? linkPlace(line.url) : site }
        return f.uppercased() + site.dropFirst()
    }

    enum Callout: String { case note, tip, important, warning, caution }

    /// A quote's callout kind (its first line is "[!WARNING]" etc.) and the text after it, or nil.
    static func calloutOf(_ text: String) -> (kind: Callout, rest: String)? {
        let t = String(text.drop { $0 == " " || $0 == "\n" || $0 == "\t" })
        guard let g = groups(alert, t), let kind = Callout(rawValue: g[1].lowercased()) else { return nil }
        return (kind, String(t.dropFirst(g[0].count)).trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// The message a card's form sends: one "label: value" line per field (several lines indented below the label).
    static func fieldsReply(_ labels: [String], _ values: [String]) -> String {
        labels.enumerated().map { i, label in
            let v = (i < values.count ? values[i] : "").trimmingCharacters(in: .whitespacesAndNewlines)
            if v.isEmpty { return "\(label): (left empty)" }
            if v.contains("\n") { return "\(label):\n" + v.split(separator: "\n", omittingEmptySubsequences: false).map { "  \($0)" }.joined(separator: "\n") }
            return "\(label): \(v)"
        }.joined(separator: "\n")
    }

    /// The first field without a value (the one that takes the focus when the card comes in), nil when all have one.
    static func firstEmptyField(_ values: [String]) -> Int? {
        values.firstIndex { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    /// Where ↵ in field `i` goes (web Dock.tsx `onEnter`): the next empty field after it, else the next one; after the
    /// last one a card without options sends the form (`send`), one with options leaves the keyboard (`done`).
    enum AfterField: Equatable { case field(Int), send, done }
    static func afterField(_ i: Int, values: [String], hasOptions: Bool) -> AfterField {
        if let next = values.indices.first(where: { $0 > i && values[$0].trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) { return .field(next) }
        if i + 1 < values.count { return .field(i + 1) }
        return hasOptions ? .done : .send
    }

    /// The first empty field takes the keyboard when the card comes in, but never while the person types elsewhere.
    static func autofocusField(_ values: [String], typing: Bool) -> Int? {
        typing ? nil : firstEmptyField(values)
    }

    /// An option's reply with the form's filled values in front (web/cardparts.ts `replyWithFields`): a pick on a card
    /// with fields sends what was typed in them too.
    static func replyWithFields(_ labels: [String], _ values: [String], _ reply: String) -> String {
        let filled = labels.indices.filter { i in !(i < values.count ? values[i] : "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard !filled.isEmpty else { return reply }
        return fieldsReply(filled.map { labels[$0] }, filled.map { values[$0] }) + "\n" + reply
    }

    private static let quotePrefix = try! NSRegularExpression(pattern: "^(?:>\\s*)+")
    private static let listPrefix = try! NSRegularExpression(pattern: "^(?:[-*+•]|\\d{1,3}[.)])\\s+")

    private static func trimSlash(_ url: String) -> String {
        url.hasSuffix("/") ? String(url.dropLast()) : url
    }

    /// URLs already shown as link rows in a card's markdown (trailing slash stripped), so LinkChips does not repeat them.
    static func linkRowUrls(_ texts: [String?]) -> Set<String> {
        var out: Set<String> = []
        for t in texts {
            guard let t, !t.isEmpty else { continue }
            var fence = false
            for raw in t.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n") {
                let s = raw.trimmingCharacters(in: .whitespaces)
                if s.hasPrefix("```") || s.hasPrefix("~~~") { fence.toggle(); continue }
                if fence { continue }
                var line = quotePrefix.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: "")
                line = listPrefix.stringByReplacingMatches(in: line, range: NSRange(line.startIndex..., in: line), withTemplate: "")
                if let row = linkLine(line) { out.insert(trimSlash(row.url)) }
            }
        }
        return out
    }

    /// In a line of a quote: a code span, a link's address (a title or `<…>` too; a label may hold an image or brackets,
    /// an address up to three levels of brackets), `<url>`, a bare address in any case (each of `UrlFind.char`: it ends at
    /// punctuation outside ASCII and at a direction mark), an escaped sign (web/cardparts.ts `QUOTE_PARTS`). A link's
    /// address and title are split by ASCII spaces only, as in CommonMark. Then: what looks like a link but is none (a
    /// space in the address, an open title) is kept as written. Last: a U+0001 of the text itself waits too.
    private static let inner = #"(?:\\.|[^\[\]`\n\\]|`[^`\n]*`)*"#
    private static let label = #"(?:\\.|[^\[\]`\n\\]|`[^`\n]*`|!\[\#(inner)\]\([^()\n]*\)|\[\#(inner)\](?!\())*"#
    /// Up to three levels of brackets, each level read one way only (no backtracking that grows with the text).
    private static func nested(_ c: String) -> String { #"(?:\#(c)|\((?:\#(c)|\((?:\#(c)|\(\#(c)*\))*\))*\))*"# }
    private static let dest = nested(#"[^()\x{00}-\x{20}]"#)
    private static let loose = nested(#"[^()\n]"#)
    private static let quoteParts = try! NSRegularExpression(pattern: #"(`[^`\n]*`)|!?\[\#(label)\]\([ \t\n]*(?:<([^<>\n]*)>|(\#(dest)))(?:[ \t\n]+(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\([^()\n]*\)))?[ \t\n]*\)|<([hH][tT][tT][pP][sS]?://"# + UrlFind.char("<>`") + #"+)>|((?:[hH][tT][tT][pP][sS]?://|[wW][wW][wW]\.)"# + UrlFind.char("<>`") + #"+)|\\([!-/:-@\[-`{-~])|(!?\[\#(label)\]\(\#(loose)\))|(\x{01})"#)
    /// What the chat would take into an address right after one.
    private static let urlRun = try! NSRegularExpression(pattern: "^" + UrlFind.char("<>`") + "+")
    private static let escaped = try! NSRegularExpression(pattern: #"\\([!-/:-@\[-`{-~])"#)
    /// A fence: its indent, then ``` (with no backtick after it on the line, that is a code span) or ~~~.
    private static let fence = try! NSRegularExpression(pattern: #"^([ \t]*)(?:(`{3,})(?![^\n]*`)|(~{3,}))"#)
    /// A list's mark and the spaces or tabs after it (a no-break space is text).
    private static let listMark = try! NSRegularExpression(pattern: #"^([ \t]*)(?:[*+-]|(\d{1,9}[.)]))[ \t]+"#)
    private static let held = try! NSRegularExpression(pattern: #"\x{1}(\d+)\x{1}"#)

    /// What Copy on a card's quote (a text to send) writes, from its Markdown: each line as it reads (`unmarkedLine`),
    /// every link as its whole address (a bare one ends as in the chat, `UrlFind.end`), a list item with its mark and indent
    /// and a code block's lines as written (web/cardparts.ts `quoteCopy`, the "quoteCopy" cases of
    /// web/cardparts.cases.json). An address or an escaped sign waits as U+0001<n>U+0001 while the marks go.
    static func quoteCopy(_ md: String) -> String {
        func group(_ m: NSTextCheckingResult, _ i: Int, _ ns: NSString) -> String? {
            m.range(at: i).location == NSNotFound ? nil : ns.substring(with: m.range(at: i))
        }
        var open = ""
        // Where the last list item's text starts: a fence may be indented that far (and 3 more), as under a list item.
        var item = 0
        var lines: [String] = []
        for line in md.components(separatedBy: "\n") {
            let ns = line as NSString
            let all = NSRange(location: 0, length: ns.length)
            let fm = fence.firstMatch(in: line, range: all)
            let f = fm.flatMap { group($0, 2, ns) ?? group($0, 3, ns) }
            if !open.isEmpty {
                if let f, f.first == open.first, f.count >= open.count, line.trimmingCharacters(in: .whitespaces).count == f.count { open = "" } else { lines.append(line) }
                continue
            }
            if let fm, let f, (group(fm, 1, ns) ?? "").count <= item + 3 { open = f; continue }
            let list = listMark.firstMatch(in: line, range: all)
            if let list { item = list.range.length }
            else if !line.trimmingCharacters(in: .whitespaces).isEmpty, line.prefix(while: { $0 == " " || $0 == "\t" }).count < item { item = 0 }
            let rest = list.map { ns.substring(from: $0.range.length) } ?? line
            let rs = rest as NSString
            var kept: [String] = []
            // Which of them are addresses: one never runs on into what follows it.
            var address = Set<Int>()
            func hold(_ s: String, _ isAddress: Bool = false) -> String {
                if isAddress { address.insert(kept.count) }
                kept.append(s)
                return "\u{1}\(kept.count - 1)\u{1}"
            }
            var text = ""
            var at = 0
            for m in quoteParts.matches(in: rest, range: NSRange(location: 0, length: rs.length)) {
                text += rs.substring(with: NSRange(location: at, length: m.range.location - at))
                if let code = group(m, 1, rs) { text += code }
                // An empty address, or what is no link in Markdown: as written.
                else if group(m, 7, rs) != nil || group(m, 3, rs) == "" { text += hold(rs.substring(with: m.range)) }
                else if let sign = group(m, 6, rs) ?? group(m, 8, rs) { text += hold(sign) }
                else if let bare = group(m, 5, rs) { let url = UrlFind.end(bare, md: true); text += hold(url, true) + String(bare.dropFirst(url.count)) }
                else {
                    // A link's address as marked reads it: an escaped sign in it is the sign.
                    let url = group(m, 2, rs) ?? group(m, 3, rs) ?? group(m, 4, rs) ?? ""
                    text += hold(escaped.stringByReplacingMatches(in: url, range: NSRange(location: 0, length: (url as NSString).length), withTemplate: "$1"), true)
                }
                at = m.range.location + m.range.length
            }
            // What is left of link syntax is no link (one of its parts waits already): it stays as written, never its label.
            let left = (text + rs.substring(from: at)).components(separatedBy: "](")
            let plain = left.dropFirst().reduce(left[0]) { $0 + hold("](") + $1 }.unmarkedLine as NSString
            var out = ""
            var ends: [(Int, Int)] = []
            var from = 0
            for m in held.matches(in: plain as String, range: NSRange(location: 0, length: plain.length)) {
                out += plain.substring(with: NSRange(location: from, length: m.range.location - from))
                let n = Int(plain.substring(with: m.range(at: 1))) ?? -1
                let s = kept.indices.contains(n) ? kept[n] : plain.substring(with: m.range)
                let start = (out as NSString).length
                out += s
                if address.contains(n) { ends.append((start, (out as NSString).length)) }
                from = m.range.location + m.range.length
            }
            out += plain.substring(from: from)
            // A space after an address where the chat would take what follows into it: "[a](…/a)[b](…/b)" and "[Docs](…)s".
            for (start, end) in ends.reversed() {
                let o = out as NSString
                let after = o.substring(from: end)
                let run = urlRun.firstMatch(in: after, range: NSRange(location: 0, length: (after as NSString).length)).map { (after as NSString).substring(with: $0.range) } ?? ""
                let url = o.substring(with: NSRange(location: start, length: end - start))
                if !run.isEmpty, (UrlFind.end(url + run, md: true) as NSString).length > (url as NSString).length {
                    out = o.substring(to: end) + " " + after
                }
            }
            if let list { lines.append((group(list, 1, ns) ?? "") + (group(list, 2, ns) ?? "-") + " " + out) } else { lines.append(out) }
        }
        // Only empty lines go at the ends: a code line keeps its indent.
        return lines.joined(separator: "\n").replacingOccurrences(of: #"^(?:[ \t]*\n)+|(?:\n[ \t]*)+$"#, with: "", options: .regularExpression)
    }

    /// A card's quote that starts at `lines[at]` (a line starting with `>`): its Markdown, each line without its `>` and
    /// one space after it (a tab right after it: the rest of its stop of 4, as marked does on the web), and the index after it.
    static func quoteAt(_ lines: [String], _ at: Int) -> (source: String, next: Int) {
        var i = at
        var q: [String] = []
        while i < lines.count, lines[i].drop(while: { $0.isWhitespace }).hasPrefix(">") {
            let chars = Array(lines[i])
            var col = 0
            var k = 0
            while chars[k] != ">" { col = chars[k] == "\t" ? col + 4 - col % 4 : col + 1; k += 1 }
            col += 1
            k += 1
            // One space after `>` goes; a tab there leaves the rest of its stop.
            var lead = ""
            if k < chars.count, chars[k] == " " { k += 1 }
            else if k < chars.count, chars[k] == "\t" { k += 1; lead = String(repeating: " ", count: 3 - col % 4) }
            q.append(lead + String(chars[k...]))
            i += 1
        }
        return (q.joined(separator: "\n"), i)
    }

    /// The Markdown of each quote in `md`, one after the other (`quoteAt`; the "quoteSources" cases).
    static func quoteSources(_ md: String) -> [String] {
        let lines = md.components(separatedBy: "\n")
        var out: [String] = []
        var i = 0
        while i < lines.count {
            if lines[i].drop(while: { $0.isWhitespace }).hasPrefix(">") { let q = quoteAt(lines, i); out.append(q.source); i = q.next } else { i += 1 }
        }
        return out
    }

    /// Links not already shown as link rows in the card's own text.
    static func extraLinks(_ links: [LinkItem], in texts: [String?]) -> [LinkItem] {
        guard !links.isEmpty else { return links }
        let shown = linkRowUrls(texts)
        return shown.isEmpty ? links : links.filter { !shown.contains(trimSlash($0.url)) }
    }
}
