import Foundation

/// A count, short: 950, 1.2k, 12k, 3.4M, 1.2B. The port of kit/lib/count.mjs `shortCount`, the one rule for every
/// shortened number (token counts, GitHub stars). ShortCountTests runs every case of web/count.cases.json, the same
/// cases the web and Android run; change the three together.
///
/// Under 1000 the number itself; else k, M or B with one decimal below 10 of the unit; a value that rounds to 1000
/// reads in the next unit (999,500 is "1M"); halves round up.
enum ShortCount {
    private static let units: [(Double, String)] = [(1, ""), (1e3, "k"), (1e6, "M"), (1e9, "B")]

    /// The count short; `sep` the decimal separator (the person's language by default).
    static func text(_ n: Double, sep: String? = nil) -> String {
        let a = abs(n)
        var i = a >= 1e9 ? 3 : a >= 1e6 ? 2 : a >= 1e3 ? 1 : 0
        func at(_ i: Int) -> Double {
            let u = units[i].0
            let p: Double = i > 0 && a < 10 * u ? 10 : 1
            return (a * p / u).rounded() / p
        }
        var v = at(i)
        while v >= 1000 && i < units.count - 1 {
            i += 1
            v = at(i)
        }
        let digits = v == v.rounded() ? String(Int(v)) : String(v).replacingOccurrences(of: ".", with: sep ?? L10n.shared.locale.decimalSeparator ?? ".")
        return (n < 0 && v != 0 ? "-" : "") + digits + units[i].1
    }
}
