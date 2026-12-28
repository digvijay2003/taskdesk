import CryptoKit
import Foundation

// Passkeys in Dreamshift's own vaults (docs/passwords.md "Passkeys"), the part the app and its AutoFill extension share:
// the sealed `passkey` field's JSON (pwstore.ts `Passkey`), and WebAuthn as a passkey provider does it: the
// authenticator data, the "none" attestation of a new passkey and the ES256 signature of a sign-in. The reference is
// server/webauthn.ts; PasskeyTests matches server/passkey.cases.json byte for byte. Android has the same in
// vault/Passkeys.kt.

/// A passkey as the vault keeps it (sealed): ids and the 32-byte P-256 key base64url, ES256 only.
struct PwPasskey: Codable, Equatable {
    var v = 1
    var rpId: String
    var credentialId: String
    var userHandle: String
    var userName: String
    var userDisplayName: String?
    var key: String
    var alg = -7
    var createdAt: Double

    var credentialIdData: Data { Data(base64url: credentialId) ?? Data() }
    var userHandleData: Data { Data(base64url: userHandle) ?? Data() }

    func signingKey() throws -> P256.Signing.PrivateKey {
        guard let raw = Data(base64url: key), raw.count == 32 else { throw PwWebAuthn.Failure.badKey }
        return try P256.Signing.PrivateKey(rawRepresentation: raw)
    }

    /// A new passkey for a site: a fresh key and a random 16-byte credential id, made on this phone.
    static func make(rpId: String, userName: String, userHandle: Data, displayName: String? = nil, now: Date = Date()) -> PwPasskey {
        let k = P256.Signing.PrivateKey()
        var id = Data(count: 16)
        _ = id.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, 16, $0.baseAddress!) }
        return PwPasskey(rpId: rpId.lowercased(), credentialId: id.base64url, userHandle: userHandle.base64url, userName: userName, userDisplayName: displayName?.isEmpty == false ? displayName : nil, key: k.rawRepresentation.base64url, createdAt: (now.timeIntervalSince1970 * 1000).rounded())
    }

    /// The JSON that is sealed (the server checks the same fields, pwstore.ts cleanPasskey).
    func json() throws -> String {
        let e = JSONEncoder()
        e.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return String(decoding: try e.encode(self), as: UTF8.self)
    }

    static func parse(_ s: String) throws -> PwPasskey {
        let p = try JSONDecoder().decode(PwPasskey.self, from: Data(s.utf8))
        guard p.v == 1, p.alg == -7 else { throw PwWebAuthn.Failure.unsupported }
        return p
    }
}

/// The little CBOR WebAuthn needs: integers, byte and text strings, maps in the order given (CTAP2's canonical order is
/// written by the callers).
enum PwCBOR {
    indirect enum Value { case int(Int), bytes(Data), text(String), map([(Value, Value)]) }

    static func head(_ major: UInt8, _ n: UInt64) -> Data {
        let m = major << 5
        switch n {
        case 0 ..< 24: return Data([m | UInt8(n)])
        case 24 ..< 0x100: return Data([m | 24, UInt8(n)])
        case 0x100 ..< 0x10000: return Data([m | 25, UInt8(n >> 8), UInt8(n & 0xFF)])
        default: return Data([m | 26, UInt8((n >> 24) & 0xFF), UInt8((n >> 16) & 0xFF), UInt8((n >> 8) & 0xFF), UInt8(n & 0xFF)])
        }
    }

    static func encode(_ v: Value) -> Data {
        switch v {
        case let .int(i): return i >= 0 ? head(0, UInt64(i)) : head(1, UInt64(-1 - i))
        case let .bytes(d): return head(2, UInt64(d.count)) + d
        case let .text(s): let d = Data(s.utf8); return head(3, UInt64(d.count)) + d
        case let .map(kv): return kv.reduce(head(5, UInt64(kv.count))) { $0 + encode($1.0) + encode($1.1) }
        }
    }
}

enum PwWebAuthn {
    enum Failure: LocalizedError {
        case badKey, unsupported, otherSite(String), otherPasskey
        var errorDescription: String? {
            switch self {
            case .badKey: return tr("This passkey's key is damaged.")
            case .unsupported: return tr("Dreamshift makes ES256 passkeys only, and this site does not take them.")
            case let .otherSite(rp): return tr("This passkey belongs to {site}, not to this site.", ["site": rp])
            case .otherPasskey: return tr("The site asked for another passkey.")
            }
        }
    }

    /// Dreamshift's AAGUID (server/webauthn.ts AAGUID).
    static let aaguid = Data([0xE7, 0xDD, 0x41, 0x94, 0x41, 0xB1, 0x43, 0xA8, 0xBF, 0x5D, 0xA2, 0x27, 0x12, 0xA8, 0x58, 0x3E])
    /// User present + verified (Face ID), backup eligible + backed up (synced through the vault).
    static let signFlags: UInt8 = 0x1D
    /// The same plus attested credential data.
    static let makeFlags: UInt8 = 0x5D

    /// The COSE_Key of an ES256 public key, keys in CTAP2's canonical order (1, 3, -1, -2, -3).
    static func coseKey(_ pub: P256.Signing.PublicKey) -> Data {
        let xy = pub.x963Representation.dropFirst()
        return PwCBOR.encode(.map([(.int(1), .int(2)), (.int(3), .int(-7)), (.int(-1), .int(1)), (.int(-2), .bytes(Data(xy.prefix(32)))), (.int(-3), .bytes(Data(xy.suffix(32))))]))
    }

    /// rpIdHash ‖ flags ‖ signCount (‖ AAGUID ‖ credential id length ‖ credential id ‖ COSE key, for a new passkey).
    static func authenticatorData(rpId: String, flags: UInt8, signCount: UInt32 = 0, attested: (credentialId: Data, publicKey: P256.Signing.PublicKey)? = nil) -> Data {
        var d = Data(SHA256.hash(data: Data(rpId.utf8)))
        d.append(flags)
        d.append(contentsOf: [UInt8(signCount >> 24 & 0xFF), UInt8(signCount >> 16 & 0xFF), UInt8(signCount >> 8 & 0xFF), UInt8(signCount & 0xFF)])
        if let a = attested {
            d.append(aaguid)
            d.append(contentsOf: [UInt8(a.credentialId.count >> 8 & 0xFF), UInt8(a.credentialId.count & 0xFF)])
            d.append(a.credentialId)
            d.append(coseKey(a.publicKey))
        }
        return d
    }

    /// A new passkey's attestation object: format "none", keys in canonical order (fmt, attStmt, authData).
    static func attestationObject(_ authData: Data) -> Data {
        PwCBOR.encode(.map([(.text("fmt"), .text("none")), (.text("attStmt"), .map([])), (.text("authData"), .bytes(authData))]))
    }

    /// What the phone answers a registration with.
    static func register(_ p: PwPasskey) throws -> (authenticatorData: Data, attestationObject: Data) {
        let ad = authenticatorData(rpId: p.rpId, flags: makeFlags, attested: (p.credentialIdData, try p.signingKey().publicKey))
        return (ad, attestationObject(ad))
    }

    /// A sign-in: the authenticator data and the DER ES256 signature over authenticatorData ‖ clientDataHash. The site
    /// (`rpId`, as iOS or the browser checked it against the page) must be the passkey's own.
    static func assert(_ p: PwPasskey, rpId: String, clientDataHash: Data, allowed: [Data] = []) throws -> (authenticatorData: Data, signature: Data) {
        guard p.rpId == rpId.lowercased() else { throw Failure.otherSite(p.rpId) }
        guard allowed.isEmpty || allowed.contains(p.credentialIdData) else { throw Failure.otherPasskey }
        let ad = authenticatorData(rpId: p.rpId, flags: signFlags)
        let sig = try p.signingKey().signature(for: ad + clientDataHash)
        return (ad, sig.derRepresentation)
    }
}

/// A new passkey saved into a vault: the body of POST /api/vault/passwords/item with the passkey and the account name
/// sealed here to the vault's key (pwstore.ts putSealedItem), like a saved login (PwSave).
enum PwPasskeySave {
    static func body(person: String, vault v: PwVault, passkey p: PwPasskey, title: String? = nil, id: String = PwCrypto.newId()) throws -> [String: Any] {
        func seal(_ f: String, _ val: String) throws -> [String: Any] {
            let s = try PwCrypto.seal(val, vault: v, person: person, item: id, field: f)
            return ["v": s.v, "epk": s.epk, "box": s.box, "kid": s.kid]
        }
        var fields: [String: Any] = ["passkey": try seal("passkey", try p.json())]
        if !p.userName.isEmpty { fields["username"] = try seal("username", p.userName) }
        let t = (title ?? "").trimmingCharacters(in: .whitespaces)
        return ["vault": v.slug, "id": id, "kind": "passkey", "title": t.isEmpty ? p.rpId : t, "urls": ["https://\(p.rpId)"], "fields": fields]
    }

    /// The vaults a passkey can go to: only those this phone opens (else it could not sign in with it here).
    static func vaults(_ page: PwPage) -> [PwVault] { page.vaults.filter { $0.keep != nil } }

    /// The vault offered first: one that already holds something for the site, else the first that opens here.
    static func suggested(_ page: PwPage, rpId: String) -> PwVault? {
        let all = vaults(page)
        return all.first { v in v.items.contains { PwShared.fits($0.hosts, rpId) } } ?? all.first
    }
}

extension Data {
    init?(base64url s: String) {
        var b = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b.count % 4 != 0 { b += "=" }
        self.init(base64Encoded: b)
    }

    var base64url: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    init?(hex: String) {
        var d = Data()
        var i = hex.startIndex
        while i < hex.endIndex {
            let j = hex.index(i, offsetBy: 2, limitedBy: hex.endIndex) ?? hex.endIndex
            guard let b = UInt8(hex[i ..< j], radix: 16) else { return nil }
            d.append(b)
            i = j
        }
        self = d
    }
}
