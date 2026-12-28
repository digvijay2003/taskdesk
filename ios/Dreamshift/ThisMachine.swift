import Foundation

/// Whether a host is this device itself: the port of kit/lib/localaddr.mjs isThisMachine (localhost, any name under
/// .localhost, 127.0.0.0/8, 0.0.0.0, ::1, :: and their IPv4-mapped forms; brackets, any case, a trailing dot). The
/// cases are in web/localaddr.cases.json (`thisMachine`), the same ones kit/test/localaddr.test.mjs and Android's
/// ThisMachineTest run.
enum ThisMachine {
    static func host(_ host: String) -> Bool {
        var h = host.lowercased()
        if h.hasPrefix("[") { h.removeFirst() }
        if h.hasSuffix("]") { h.removeLast() }
        if h.hasSuffix(".") { h.removeLast() }
        if h == "localhost" || h.hasSuffix(".localhost") || h == "0.0.0.0" || h == "::1" || h == "::" { return true }
        if h.hasPrefix("::ffff:"), let n = mapped(String(h.dropFirst(7))) { return n >> 24 == 127 || n == 0 }
        guard let n = v4Number(h) else { return false }
        return n >> 24 == 127
    }

    /// a.b.c.d as a number, or nil when it is no IPv4 address as a URL writes it (0 to 255, no leading zero).
    private static func v4Number(_ h: String) -> Int? {
        let parts = h.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return nil }
        var n = 0
        for p in parts {
            guard (1...3).contains(p.count), p.allSatisfy({ $0.isASCII && $0.isNumber }), p.count == 1 || p.first != "0",
                  let v = Int(p), v <= 255 else { return nil }
            n = n * 256 + v
        }
        return n
    }

    /// The IPv4 number after "::ffff:": dotted (127.0.0.1) or as two hex groups (7f00:1, as a URL writes it).
    private static func mapped(_ rest: String) -> Int? {
        if let n = v4Number(rest) { return n }
        let g = rest.split(separator: ":", omittingEmptySubsequences: false)
        let hex = { (s: Substring) in (1...4).contains(s.count) && s.allSatisfy { $0.isASCII && $0.isHexDigit } }
        guard g.count == 2, hex(g[0]), hex(g[1]), let a = Int(g[0], radix: 16), let b = Int(g[1], radix: 16) else { return nil }
        return a * 65536 + b
    }
}
