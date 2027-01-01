import Foundation

/// Where a web address in running text ends: the iPhone's port of web/urlfind.ts. All three apps run the cases of
/// web/urlfind.cases.json (UrlFindTests here).
enum UrlFind {
    /// One character of an address, for an ICU pattern: an ASCII sign other than a space, or any other character that is
    /// neither a space, punctuation (`\p{P}`) nor an invisible format mark (`\p{Cf}`: the direction marks of mixed
    /// Arabic or Hebrew and Latin text). `not`: the ASCII signs the finder keeps out on top, as written inside a
    /// character class (`<>\[\]`; ICU needs `\[` there).
    /// U+0085 is no space here, as in JavaScript's `\s` (ICU's `\s` takes it).
    static func char(_ not: String = "") -> String { #"(?:\u0085|(?![\s\p{Cf}"# + not + #"])(?:[!-~]|\P{P}))"# }

    private static let afterHost = try! NSRegularExpression(pattern: #"^([a-z][\w+.-]*://[^/?#']*)'.*$"#, options: [.caseInsensitive, .dotMatchesLineSeparators])

    /// An address without the signs after it that are not part of it: the `.,;:!?` that end a sentence, a quote, the
    /// `*` and backtick around it, a `)` or `]` without its opening one, and an apostrophe right after the host with all
    /// after it. `md` (Markdown) also drops `_` and `~`.
    static func end(_ url: String, md: Bool = false) -> String {
        let ns = url as NSString
        var u = afterHost.stringByReplacingMatches(in: url, range: NSRange(location: 0, length: ns.length), withTemplate: "$1")
        let ends: Set<Character> = md ? [".", ",", ";", ":", "!", "?", "'", "\"", "*", "`", "_", "~"] : [".", ",", ";", ":", "!", "?", "'", "\"", "*", "`"]
        while let last = u.last {
            if ends.contains(last) { u.removeLast(); continue }
            if last == ")" || last == "]" {
                let open: Character = last == ")" ? "(" : "["
                if u.filter({ $0 == open }).count < u.filter({ $0 == last }).count { u.removeLast(); continue }
            }
            return u
        }
        return u
    }
}
