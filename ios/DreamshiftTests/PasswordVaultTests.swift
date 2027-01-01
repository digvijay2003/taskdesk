import CryptoKit
import XCTest
@testable import Dreamshift

/// The phone's half of Dreamshift's own vaults (server/pwstore.ts): server/pwstore.cases.json (made by
/// scripts/pwstore-cases.ts; Android's PasswordsTest opens the same file) opens here the way PasswordVaults.swift does
/// it: the keep box gives the vault's token, its key opens every field. And a field sealed here opens again with the
/// same key (what the server stores).
final class PasswordVaultTests: XCTestCase {
    /// The file: the vault as the phone listener hands it over, the phone's key (hex) and every field's plain value.
    struct File: Decodable { var d: String; var publicKey: String; var page: PwPage; var plain: [String: [String: String]] }
    /// What the tests use of it: the live login's password box and the vault it belongs to.
    struct Cases { var file: File; var person: String; var vault: String; var shown: PwVault; var item: String; var field: String; var plain: String; var keep: PwSealed; var sealed: PwSealed; var phone: P256.KeyAgreement.PrivateKey }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: PasswordVaultTests.self).url(forResource: "pwstore.cases", withExtension: "json"))
        let f = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        let v = try XCTUnwrap(f.page.vaults.first)
        let login = try XCTUnwrap(v.items.first { $0.kind == "login" && !$0.archived })
        var bytes = Data()
        var hex = Substring(f.d)
        while !hex.isEmpty { bytes.append(try XCTUnwrap(UInt8(hex.prefix(2), radix: 16))); hex = hex.dropFirst(2) }
        let phone = try P256.KeyAgreement.PrivateKey(rawRepresentation: bytes)
        XCTAssertEqual(phone.publicKey.x963Representation.base64EncodedString(), f.publicKey)
        return Cases(file: f, person: f.page.person, vault: v.slug, shown: v, item: login.id, field: "password", plain: try XCTUnwrap(f.plain[login.id]?["password"]), keep: try XCTUnwrap(v.keep), sealed: try XCTUnwrap(login.fields["password"]), phone: phone)
    }

    private func token(_ c: Cases) throws -> String {
        let data = try Sealing.open(v: c.keep.v, epk: c.keep.epk, box: c.keep.box, recipient: c.phone.publicKey.x963Representation, .keep, person: c.person, vault: c.vault) { try c.phone.sharedSecretFromKeyAgreement(with: $0) }
        return String(decoding: data, as: UTF8.self)
    }

    func testOpensTheServersVault() throws {
        let c = try cases()
        let vault = PwVault(slug: c.vault, name: c.shown.name, level: c.shown.level, publicKey: c.shown.publicKey, keep: c.keep, from: nil, items: [])
        let key = try PwCrypto.key(fromToken: token(c), person: c.person, vault: vault)
        XCTAssertEqual(try PwCrypto.open(c.sealed, key: key, person: c.person, vault: c.vault, item: c.item, field: c.field), c.plain)
        // Every field of every live item holds its plain value; the archived one has none in the file.
        for item in c.shown.items where !item.archived {
            let want = try XCTUnwrap(c.file.plain[item.id])
            XCTAssertEqual(Set(item.fields.keys), Set(want.keys))
            for (field, sealed) in item.fields {
                let got = try PwCrypto.open(sealed, key: key, person: c.person, vault: c.vault, item: item.id, field: field)
                if field == "card" {
                    XCTAssertEqual(try JSONDecoder().decode(PwCardValue.self, from: Data(got.utf8)), try JSONDecoder().decode(PwCardValue.self, from: Data(want[field]!.utf8)))
                } else {
                    XCTAssertEqual(got, want[field])
                }
            }
        }
        // Another item's AAD does not open it, nor another field's name.
        XCTAssertThrowsError(try PwCrypto.open(c.sealed, key: key, person: c.person, vault: c.vault, item: "x", field: c.field))
        XCTAssertThrowsError(try PwCrypto.open(c.sealed, key: key, person: c.person, vault: c.vault, item: c.item, field: "username"))
        // A token of another person is refused.
        XCTAssertThrowsError(try PwCrypto.key(fromToken: token(c), person: "someone", vault: vault))
        // Sealed here, as the server will store it.
        let s = try PwCrypto.seal("new-secret", vault: vault, person: c.person, item: c.item, field: "password")
        XCTAssertEqual(s.kid, PwCrypto.keyCode(c.shown.publicKey))
        XCTAssertEqual(try PwCrypto.open(s, key: key, person: c.person, vault: c.vault, item: c.item, field: "password"), "new-secret")
    }

    /// GET /api/vault/passwords leaves the keys out of `items` and says how many there are: such a vault says so instead of looking empty.
    func testAVaultOfKeysSaysSoInsteadOfLookingEmpty() throws {
        let login = { (id: String, archived: Bool) in #"{"id":"\#(id)","kind":"login","title":"x","urls":[],"hosts":[],"updatedAt":0,"archived":\#(archived),"fields":{}}"# }
        let page = try JSONDecoder().decode(PwPage.self, from: Data(#"""
        {"person":"p","vaults":[
          {"slug":"keys","name":"Keys","level":"free","publicKey":"","secrets":2,"items":[]},
          {"slug":"mixed","name":"Mixed","level":"free","publicKey":"","secrets":1,"items":[\#(login("a", false))]},
          {"slug":"old","name":"Only archived logins","level":"free","publicKey":"","secrets":1,"items":[\#(login("b", true))]},
          {"slug":"empty","name":"Empty","level":"free","publicKey":"","secrets":0,"items":[]},
          {"slug":"before","name":"From a server that does not say","level":"free","publicKey":"","items":[]}]}
        """#.utf8))
        XCTAssertEqual(page.vaults.map { $0.secrets ?? 0 }, [2, 1, 1, 0, 0])
        XCTAssertEqual(page.vaults.filter(\.onlyKeys).map(\.slug), ["keys", "old"])
    }

    /// A login saved from Safari or an app (the AutoFill extension's SaveView): sealed here to the vault, opened with its key.
    func testSavesALoginSealedToTheVault() throws {
        let c = try cases()
        let empty = PwVault(slug: c.vault, name: c.shown.name, level: c.shown.level, publicKey: c.shown.publicKey, keep: c.keep, from: nil, items: [])
        let key = try PwCrypto.key(fromToken: token(c), person: c.person, vault: empty)
        func field(_ b: [String: Any], _ f: String) throws -> PwSealed {
            let m = try XCTUnwrap((b["fields"] as? [String: [String: Any]])?[f])
            return PwSealed(v: m["v"] as! Int, epk: m["epk"] as! String, box: m["box"] as! String, kid: m["kid"] as! String)
        }
        XCTAssertEqual(PwSave.url(for: "https://www.github.com/login"), "https://github.com")
        // A new login: its own id (in every field's AAD), both fields sealed, nothing in the clear.
        let b = try PwSave.body(person: c.person, vault: empty, title: "", url: "https://example.com", user: " casey ", password: "s3cret-pw")
        let id = try XCTUnwrap(b["id"] as? String)
        XCTAssertEqual(id.count, 26)
        XCTAssertEqual(b["title"] as? String, "example.com")
        XCTAssertEqual(b["urls"] as? [String], ["https://example.com"])
        XCTAssertFalse(String(decoding: try JSONSerialization.data(withJSONObject: b), as: UTF8.self).contains("s3cret-pw"))
        XCTAssertEqual(try PwCrypto.open(field(b, "password"), key: key, person: c.person, vault: c.vault, item: id, field: "password"), "s3cret-pw")
        XCTAssertEqual(try PwCrypto.open(field(b, "username"), key: key, person: c.person, vault: c.vault, item: id, field: "username"), "casey")
        // The same site and username again: only the new password, for the login already there.
        let item = PwItem(id: id, kind: "login", title: "Example", urls: ["https://example.com"], hosts: ["example.com"], folder: nil, last4: nil, exp: nil, updatedAt: 0, archived: false, versions: 0, fields: ["username": try field(b, "username")])
        var v = empty
        v.items = [item]
        let userOf = { (it: PwItem) in it.fields["username"].flatMap { try? PwCrypto.open($0, key: key, person: c.person, vault: c.vault, item: it.id, field: "username") } }
        XCTAssertEqual(PwSave.existing(v, site: "login.example.com", user: "CASEY", userOf: userOf)?.id, id)
        XCTAssertNil(PwSave.existing(v, site: "example.com", user: "someone", userOf: userOf))
        XCTAssertNil(PwSave.existing(v, site: "other.example.org", user: "casey", userOf: userOf))
        let change = try PwSave.body(person: c.person, vault: v, title: "x", url: "https://example.com", user: "casey", password: "n3w-pw", existing: item)
        XCTAssertEqual(change["id"] as? String, id)
        XCTAssertNil(change["title"])
        XCTAssertNil(change["urls"])
        XCTAssertEqual((change["fields"] as? [String: Any])?.keys.sorted(), ["password"])
        XCTAssertEqual(try PwCrypto.open(field(change, "password"), key: key, person: c.person, vault: c.vault, item: id, field: "password"), "n3w-pw")
        XCTAssertThrowsError(try PwSave.body(person: c.person, vault: v, title: "x", url: nil, user: "u", password: ""))
        XCTAssertEqual(PwSave.suggested(PwPage(person: c.person, vaults: [empty, v]), site: "example.com")?.items.count, 1)
    }

    /// Issue #3124: the app and the AutoFill extension flush the same queue at once; a sent save goes by its id, so
    /// the other flush's removal before it never costs a different save. Old saves without an id match by content.
    func testSentSaveLeavesQueueById() {
        let a: [String: Any] = ["id": "a", PwShared.idField: "q1"]
        let b: [String: Any] = ["id": "b", PwShared.idField: "q2"]
        let c: [String: Any] = ["id": "c", PwShared.idField: "q3"]
        // The other flush already removed a; b (sent at index 1 here) must go, c must stay.
        let left = PwShared.removing(b, from: [b, c])
        XCTAssertEqual(left.map { $0["id"] as? String }, ["c"])
        XCTAssertEqual(PwShared.removing(a, from: [b, c]).count, 2)
        let old: [String: Any] = ["id": "o", "vault": "v"]
        XCTAssertEqual(PwShared.removing(old, from: [["id": "o", "vault": "w"], old, c]).map { $0["vault"] as? String }, ["w", nil])
    }

    func testSiteMatchAndGenerator() {
        XCTAssertTrue(PwShared.fits(["github.com"], "https://www.github.com/login"))
        XCTAssertTrue(PwShared.fits(["github.com"], "gist.github.com"))
        XCTAssertFalse(PwShared.fits(["github.com"], "github.com.evil.example"))
        let p = PwCrypto.generate()
        XCTAssertEqual(p.count, 24)
        XCTAssertNotNil(p.rangeOfCharacter(from: .decimalDigits))
    }

    /// RFC 6238's own vectors (the same as the server's onepass.ts and Android's Totp).
    func testOneTimeCodes() throws {
        let sha1 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  // "12345678901234567890"
        let sha256 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA"
        let sha512 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA"
        let at = { (t: Double) in Date(timeIntervalSince1970: t) }
        XCTAssertEqual(try PwTotp.code(sha1, at: at(59)), "287082")
        XCTAssertEqual(try PwTotp.code("otpauth://totp/x?secret=\(sha1)&digits=8", at: at(59)), "94287082")
        XCTAssertEqual(try PwTotp.code("otpauth://totp/x?secret=\(sha1)&digits=8", at: at(1_111_111_109)), "07081804")
        XCTAssertEqual(try PwTotp.code("otpauth://totp/x?secret=\(sha256)&digits=8&algorithm=SHA256", at: at(59)), "46119246")
        XCTAssertEqual(try PwTotp.code("otpauth://totp/x?secret=\(sha512)&digits=8&algorithm=SHA512", at: at(59)), "90693936")
        XCTAssertEqual(try PwTotp.code("otpauth://totp/x?secret=\(sha1)&digits=8", at: at(20_000_000_000)), "65353130")
        XCTAssertEqual(PwTotp.secondsLeft(sha1, at: at(59)), 1)
        XCTAssertThrowsError(try PwTotp.code("otpauth://hotp/x?secret=\(sha1)"))
        XCTAssertThrowsError(try PwTotp.code("not base32 !"))
        XCTAssertThrowsError(try PwTotp.code("JBSW"))  // too short
    }

    func testCodeLinks() throws {
        let l = try XCTUnwrap(PwOtpLink("otpauth://totp/GitHub:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub"))
        XCTAssertEqual(l.issuer, "GitHub")
        XCTAssertEqual(l.account, "alice@example.com")
        XCTAssertEqual(l.spec.digits, 6)
        XCTAssertEqual(try XCTUnwrap(PwOtpLink("otpauth://totp/Acme%20Corp:bob?secret=JBSWY3DPEHPK3PXP")).issuer, "Acme Corp")
        XCTAssertNil(PwOtpLink("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=4"))
        XCTAssertNil(PwOtpLink("otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP"))
        XCTAssertNil(PwOtpLink("https://example.com"))

        let v = PwVault(slug: "v", name: "V", level: "free", publicKey: "", keep: nil, from: nil, items: [])
        func item(_ id: String, _ title: String, _ hosts: [String]) -> PwItem {
            PwItem(id: id, kind: "login", title: title, urls: [], hosts: hosts, folder: nil, last4: nil, exp: nil, updatedAt: 0, archived: false, versions: 0, fields: [:])
        }
        let rows: [(vault: PwVault, item: PwItem, user: String?)] = [
            (v, item("a", "Mail", ["mail.example.com"]), "alice@example.com"),
            (v, item("b", "GitHub (work)", ["github.com"]), "bob"),
            (v, item("c", "GitHub", ["github.com"]), "alice@example.com"),
            (v, item("d", "Bank", ["bank.example"]), nil),
        ]
        XCTAssertEqual(l.ranks(rows).map(\.item.id), ["c", "b", "a"])
    }

    @MainActor
    func testFailedSaveKeepsPlainCacheIntactSoRetrySendsChangedFields() async throws {
        let key = P256.KeyAgreement.PrivateKey()
        let pub = key.publicKey.x963Representation.base64EncodedString()
        let person = "alice"
        var vault = PwVault(slug: "personal", name: "Personal", level: "approval", publicKey: pub, keep: nil, from: nil, items: [])
        let oldCard = PwCardValue(number: "4111111111111111", name: "Alice", expMonth: "01", expYear: "2030", cvc: "123", zip: nil)
        let newCard = PwCardValue(number: "4242424242424242", name: "Alice", expMonth: "12", expYear: "2031", cvc: "456", zip: nil)
        let item = PwItem(
            id: "item01",
            kind: "login",
            title: "Example",
            urls: ["https://example.com"],
            hosts: ["example.com"],
            folder: nil,
            last4: "1111",
            exp: "01/2030",
            updatedAt: 0,
            archived: false,
            versions: 0,
            fields: [
                "password": try PwCrypto.seal("old-pw", vault: vault, person: person, item: "item01", field: "password"),
                "notes": try PwCrypto.seal("old-note", vault: vault, person: person, item: "item01", field: "notes"),
                "card": try PwCrypto.seal(oldCard.json(), vault: vault, person: person, item: "item01", field: "card"),
            ]
        )
        vault.items = [item]

        let session = PwSession()
        session.page = PwPage(person: person, vaults: [vault])
        session.openForTests(vault: vault.slug, key: key)
        XCTAssertEqual(session.value(vault, item, "password"), "old-pw")
        XCTAssertEqual(session.value(vault, item, "notes"), "old-note")
        XCTAssertEqual(session.value(vault, item, "card"), oldCard.json())

        // First attempt fails before reaching the server: cached plaintext must stay at the saved values.
        let firstOk = await session.save(
            vault: vault,
            item: item,
            title: "Example",
            url: "https://example.com",
            values: ["password": "new-pw", "notes": ""],
            card: newCard
        ) { _ in
            throw URLError(.notConnectedToInternet)
        }
        XCTAssertFalse(firstOk)
        XCTAssertNotNil(session.error)
        XCTAssertEqual(session.value(vault, item, "password"), "old-pw")
        XCTAssertEqual(session.value(vault, item, "notes"), "old-note")
        XCTAssertEqual(session.value(vault, item, "card"), oldCard.json())

        // Retry with the same edits must still detect and send every changed field, then update the cache.
        var sentBody: [String: Any]?
        let retryOk = await session.save(
            vault: vault,
            item: item,
            title: "Example",
            url: "https://example.com",
            values: ["password": "new-pw", "notes": ""],
            card: newCard
        ) { body in
            sentBody = body
        }
        XCTAssertTrue(retryOk)
        XCTAssertNil(session.error)
        let fields = try XCTUnwrap(sentBody?["fields"] as? [String: Any])
        XCTAssertTrue(fields["notes"] is NSNull)
        let pwMap = try XCTUnwrap(fields["password"] as? [String: Any])
        let pwSealed = PwSealed(v: pwMap["v"] as! Int, epk: pwMap["epk"] as! String, box: pwMap["box"] as! String, kid: pwMap["kid"] as! String)
        XCTAssertEqual(try PwCrypto.open(pwSealed, key: key, person: person, vault: vault.slug, item: item.id, field: "password"), "new-pw")
        let cardMap = try XCTUnwrap(fields["card"] as? [String: Any])
        let cardSealed = PwSealed(v: cardMap["v"] as! Int, epk: cardMap["epk"] as! String, box: cardMap["box"] as! String, kid: cardMap["kid"] as! String)
        XCTAssertEqual(try PwCrypto.open(cardSealed, key: key, person: person, vault: vault.slug, item: item.id, field: "card"), newCard.json())
        XCTAssertEqual(session.value(vault, item, "password"), "new-pw")
        XCTAssertEqual(session.value(vault, item, "notes"), "")
        XCTAssertEqual(session.value(vault, item, "card"), newCard.json())
    }

    func testVaultTokenTrimsWhitespaceAndPadsA31ByteKey() throws {
        func b64url(_ d: Data) -> String {
            d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        // A key whose first byte is zero lost it in tokens made before pwstore.ts padded them (ConnMint.vaultKey reads it too).
        let full = Data([0]) + Data(repeating: 0x42, count: 31)
        let key = try P256.KeyAgreement.PrivateKey(rawRepresentation: full)
        let vault = PwVault(slug: "personal", name: "Personal", level: "approval", publicKey: key.publicKey.x963Representation.base64EncodedString(), keep: nil, from: nil, items: [])
        let payload = try JSONSerialization.data(withJSONObject: ["p": "alice", "v": "personal", "k": b64url(full.dropFirst())])
        let parsed = try PwCrypto.key(fromToken: " \ntdv_\(b64url(payload))\n", person: "alice", vault: vault)
        XCTAssertEqual(parsed.rawRepresentation, full)
    }

    @MainActor
    func testSavePreservesSecondaryUrls() async throws {
        let key = P256.KeyAgreement.PrivateKey()
        let item = PwItem(id: "item02", kind: "login", title: "Example", urls: ["https://a.example", "https://auth.a.example", "androidapp://com.a"], hosts: ["a.example", "auth.a.example"], folder: nil, last4: nil, exp: nil, updatedAt: 0, archived: false, versions: 0, fields: [:])
        let vault = PwVault(slug: "personal", name: "Personal", level: "approval", publicKey: key.publicKey.x963Representation.base64EncodedString(), keep: nil, from: nil, items: [item])
        let session = PwSession()
        session.page = PwPage(person: "alice", vaults: [vault])
        session.openForTests(vault: vault.slug, key: key)
        var body: [String: Any]?
        let ok = await session.save(vault: vault, item: item, title: "Example", url: "https://login.a.example", values: [:]) { body = $0 }
        XCTAssertTrue(ok)
        XCTAssertEqual(body?["urls"] as? [String], ["https://login.a.example", "https://auth.a.example", "androidapp://com.a"])
    }

    @MainActor
    func testIsOpenChecksPerVaultRatherThanGlobalUnlocked() {
        let session = PwSession()
        session.openForTests(vault: "personal", key: P256.KeyAgreement.PrivateKey())
        XCTAssertTrue(session.unlocked)
        XCTAssertTrue(session.isOpen("personal"))
        XCTAssertFalse(session.isOpen("work"))
    }
}
