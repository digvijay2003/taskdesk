import SwiftUI

/// A phone code typed by hand (web/paircode.ts, the same rules and cases: web/paircode.cases.json, PairCodeTests; Android
/// `PairCode` in Pairing.kt): the server's address and a 12-sign code from Add phone (Settings › Environments › Add ›
/// Add phone, ⇧I) for when the camera cannot scan. The phone asks the server's public sign-in address for the invite
/// link behind the code (`GET /pair/<code>`, server/paircodes.ts) and pairs with it like with a scanned one.
enum PairCode {
    static let alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    static let length = 12
    static let defaultPort = 8444

    struct Address: Equatable { var host: String; var port: Int }

    /// With or without dashes and spaces, any case, O for 0 and I or L for 1, full-width or with the Japanese long vowel
    /// mark as a dash (TextIn): the 12 signs, or nil.
    static func normalize(_ text: String) -> String? {
        let s = TextIn.plain(text).uppercased()
            .replacingOccurrences(of: "[\\s\\-_.·–—]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "O", with: "0")
            .replacingOccurrences(of: "I", with: "1")
            .replacingOccurrences(of: "L", with: "1")
        return s.count == length && s.allSatisfy({ alphabet.contains($0) }) ? s : nil
    }

    /// The code as shown: three groups of four (ABCD-EFGH-JKMN).
    static func format(_ code: String) -> String {
        var groups: [String] = []
        var rest = Substring(code)
        while !rest.isEmpty { groups.append(String(rest.prefix(4))); rest = rest.dropFirst(4) }
        return groups.joined(separator: "-")
    }

    private static func isIPv4(_ s: String) -> Bool {
        let parts = s.split(separator: ".", omittingEmptySubsequences: false)
        return parts.count == 4 && parts.allSatisfy { p in
            !p.isEmpty && p.count <= 3 && p.allSatisfy { $0.isASCII && $0.isNumber } && Int(p).map { $0 <= 255 && String($0) == p } == true
        }
    }

    private static func matches(_ s: String, _ pattern: String) -> Bool { s.range(of: pattern, options: .regularExpression) != nil }

    /// The address as the server shows it: the bare IP for `<ip>.sslip.io`, the port only when it is not 8444.
    static func displayAddress(host: String, port: Int) -> String {
        let h = host.lowercased()
        var shown = h
        if h.hasSuffix(".sslip.io") {
            let ip = String(h.dropLast(".sslip.io".count))
            if isIPv4(ip) { shown = ip }
        }
        return port == defaultPort ? shown : "\(shown):\(port)"
    }

    /// What the person typed as the server's address (an IPv4 address becomes `<ip>.sslip.io`, the name with the
    /// certificate), maybe with https:// before it, a port, or a slash after it; nil: not an address.
    static func parseAddress(_ text: String) -> Address? {
        var s = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            .replacingOccurrences(of: "^https?://", with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: "/.*$", with: "", options: .regularExpression)
        if s.hasSuffix(".") { s.removeLast() }
        var port = defaultPort
        if let r = s.range(of: ":[0-9]{1,5}$", options: .regularExpression) {
            port = Int(s[r].dropFirst()) ?? 0
            guard (1...65535).contains(port) else { return nil }
            s.removeSubrange(r)
        }
        guard !s.isEmpty, matches(s, "^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$"), !s.contains("..") else { return nil }
        if s.allSatisfy({ $0 == "." || ($0.isASCII && $0.isNumber) }) { return isIPv4(s) ? Address(host: "\(s).sslip.io", port: port) : nil }
        guard s.contains(".") else { return nil }
        return Address(host: s, port: port)
    }

    /// Where the phone asks for the invite link behind a code.
    static func url(_ a: Address, _ code: String) -> String {
        "https://\(a.host)\(a.port == 443 ? "" : ":\(a.port)")/pair/\(code)"
    }

    /// The invite link behind a typed code, or why there is none in the person's words.
    enum Result: Equatable {
        case link(String)
        case problem(String)
    }

    /// Checks what was typed, asks the server and checks its answer: the invite link must be for the same server.
    static func fetch(address addressText: String, code codeText: String) async -> Result {
        guard let a = parseAddress(addressText) else {
            return .problem(tr("Not a server address. Type it as shown next to the QR code, for example 192.0.2.10."))
        }
        guard let code = normalize(codeText) else { return .problem(tr("The code has 12 letters and digits, like ABCD-EFGH-JKMN.")) }
        guard let u = URL(string: url(a, code)) else { return .problem(tr("Not a server address. Type it as shown next to the QR code, for example 192.0.2.10.")) }
        var req = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await session.data(for: req, delegate: noRedirect)
            return answer(a, status: (response as? HTTPURLResponse)?.statusCode ?? 0, body: String(decoding: data, as: UTF8.self))
        } catch {
            return .problem(tr("Cannot reach {host}. Check the address and that the phone is online.", ["host": displayAddress(host: a.host, port: a.port)]))
        }
    }

    /// The server's answer to `GET /pair/<code>` (pure, for tests).
    static func answer(_ a: Address, status: Int, body: String) -> Result {
        let o = (try? JSONSerialization.jsonObject(with: Data(body.utf8))) as? [String: Any]
        switch status {
        case 404 where o == nil: return .problem(tr("This server cannot take typed codes yet. Scan the QR code or paste the link."))
        case 404: return .problem(tr("This code is wrong, used or expired. Make a new one on the computer."))
        case 429: return .problem(tr("Too many wrong codes. Wait 10 minutes, then try again."))
        case 200...299:
            let link = o?["link"] as? String ?? ""
            guard let url = URL(string: link), let p = Pairing.from(url: url), p.mesh?.controlHost.lowercased() == a.host else {
                return .problem(tr("The server sent no Dreamshift code."))
            }
            return .link(link)
        default: return .problem(o?["error"] as? String ?? tr("Error {code}", ["code": status]))
        }
    }

    /// No redirects: the link must come from the typed address itself (a 3xx comes back as the answer, `answer` refuses it).
    private final class NoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }
    }
    private static let noRedirect = NoRedirect()
    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.urlCache = nil
        return URLSession(configuration: c, delegate: noRedirect, delegateQueue: nil)
    }()
}

/// "Type the code instead" (PairView, the setup's J1 invite screen; Android `TypeCode`): the server's address and the
/// short code that Add phone shows under its QR code (web TypeCodeRow). `PairCode.fetch` checks both and asks the server
/// for the invite link behind the code; the link goes to `onLink` like a scanned one (false: not a Dreamshift code). A
/// whole link typed or pasted into a field is used as it is.
struct TypeCodeView: View {
    var enabled = true
    let onLink: (String) -> Bool
    @State private var address = ""
    @State private var code = ""
    @State private var problem: String?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(tr("Type the server and the code shown under the QR code on the computer."))
                .font(.footnote).foregroundStyle(Palette.inkMuted)
            field(tr("Server"), "192.0.2.10", text: $address, keyboard: .URL, caps: .never) // i18n-ignore: an address's form
            field(tr("Code"), "ABCD-EFGH-JKMN", text: $code, keyboard: .asciiCapable, caps: .characters) // i18n-ignore: a code's form
                .submitLabel(.go).onSubmit(go)
            if let problem { Text(problem).font(.footnote).foregroundStyle(Palette.danger).textSelection(.enabled) }
            Button(action: go) { Text(tr("Connect")).shimmer(busy) }
                .buttonStyle(InkButtonStyle())
            .disabled(!enabled || busy || blank(address) || blank(code))
        }
    }

    private func blank(_ s: String) -> Bool { s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private func field(_ label: String, _ hint: String, text: Binding<String>, keyboard: UIKeyboardType, caps: TextInputAutocapitalization) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            TextField(hint, text: text)
                .textInputAutocapitalization(caps).autocorrectionDisabled()
                .keyboardType(keyboard)
                .disabled(!enabled || busy)
                .padding(10)
                .background(Palette.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.line))
                .onChange(of: text.wrappedValue) { _, _ in problem = nil }
        }
    }

    private func go() {
        guard enabled, !busy, !(blank(address) && blank(code)) else { return }
        // A taskdesk:// or dreamshift:// link in either field is used as it is.
        if let link = [code, address].map({ $0.trimmingCharacters(in: .whitespacesAndNewlines) })
            .first(where: { DeepLink.canonical($0).lowercased().hasPrefix("taskdesk://") }) {
            problem = onLink(link) ? nil : tr("Not a Dreamshift code.")
            return
        }
        busy = true
        problem = nil
        Task {
            switch await PairCode.fetch(address: address, code: code) {
            case .link(let link):
                if onLink(link) { address = ""; code = "" } else { problem = tr("Not a Dreamshift code.") }
            case .problem(let text):
                problem = text
            }
            busy = false
        }
    }
}
