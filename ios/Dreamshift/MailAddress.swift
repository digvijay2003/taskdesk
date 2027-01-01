import Foundation

/// What counts as a mail address: the rule of kit/lib/mailaddr.mjs (the web, the server and Android use the same),
/// checked against the same cases (web/mailaddr.cases.json, MailAddressTests).
enum MailAddress {
    private static let email = #"\A[^ @<>",;()\\\[\]\x{00}-\x{1f}\x{7f}-\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]+@[^ @<>",;()\\\[\]\x{00}-\x{1f}\x{7f}-\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]+\.[^ @<>",;()\\\[\]\x{00}-\x{1f}\x{7f}-\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]+\z"#

    /// One plain address, at most 254 characters. `\A` and `\z`: ICU's `$` would also match before a last line break.
    static func isEmail(_ s: String) -> Bool {
        s.utf16.count <= 254 && s.range(of: email, options: .regularExpression) != nil
    }
}
