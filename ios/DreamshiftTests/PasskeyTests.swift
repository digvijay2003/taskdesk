import CryptoKit
import XCTest
@testable import Dreamshift

/// Passkeys (Passkeys.swift) against server/passkey.cases.json (made by server/webauthn.test.ts): the sealed passkey
/// opens here, the authenticator data and the attestation object match the reference byte for byte, the server's
/// signature verifies with this key, and a signature made here verifies like a site checks it.
final class PasskeyTests: XCTestCase {
    struct Vectors: Decodable { var authenticatorData: String; var signature: String?; var attestationObject: String? }
    struct Cases: Decodable {
        var person: String; var vault: String; var publicKey: String; var phonePrivate: String; var keep: PwSealed
        var item: PwItem; var passkey: PwPasskey
        var aaguid: String; var x: String; var y: String; var cose: String
        var clientDataJSON: String; var clientDataHash: String
        var assertion: Vectors; var registration: Vectors
    }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: PasskeyTests.self).url(forResource: "passkey.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    private func hex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }

    func testOpensAndMatchesTheReference() throws {
        let c = try cases()
        // The vault's key from the keep box, then the sealed passkey.
        let phone = try P256.KeyAgreement.PrivateKey(rawRepresentation: XCTUnwrap(Data(base64Encoded: c.phonePrivate)))
        let token = try Sealing.open(v: c.keep.v, epk: c.keep.epk, box: c.keep.box, recipient: phone.publicKey.x963Representation, .keep, person: c.person, vault: c.vault) { try phone.sharedSecretFromKeyAgreement(with: $0) }
        let vault = PwVault(slug: c.vault, name: "Passkeys", level: "approval", publicKey: c.publicKey, keep: c.keep, from: nil, items: [c.item])
        let key = try PwCrypto.key(fromToken: String(decoding: token, as: UTF8.self), person: c.person, vault: vault)
        let raw = try PwCrypto.open(XCTUnwrap(c.item.fields["passkey"]), key: key, person: c.person, vault: c.vault, item: c.item.id, field: "passkey")
        let pk = try PwPasskey.parse(raw)
        var expected = c.passkey
        expected.key = Data(SHA256.hash(data: Data(expected.key.utf8))).base64url
        XCTAssertEqual(pk, expected)
        XCTAssertEqual(c.item.kind, "passkey")
        XCTAssertEqual(c.item.hosts, [pk.rpId])

        // Byte for byte as server/webauthn.ts.
        XCTAssertEqual(PwWebAuthn.aaguid, Data(hex: c.aaguid.replacingOccurrences(of: "-", with: "")))
        let pub = try pk.signingKey().publicKey
        let x = try XCTUnwrap(Data(base64url: c.x)), y = try XCTUnwrap(Data(base64url: c.y))
        XCTAssertEqual(pub.x963Representation, Data([4]) + x + y)
        XCTAssertEqual(hex(PwWebAuthn.coseKey(pub)), c.cose)
        let reg = try PwWebAuthn.register(pk)
        XCTAssertEqual(hex(reg.authenticatorData), c.registration.authenticatorData)
        XCTAssertEqual(hex(reg.attestationObject), c.registration.attestationObject)
        XCTAssertEqual(hex(Data(SHA256.hash(data: Data(c.clientDataJSON.utf8)))), c.clientDataHash)

        // The reference's signature verifies with this key; one made here does too, over the same bytes.
        let cdh = try XCTUnwrap(Data(hex: c.clientDataHash))
        let ref = try P256.Signing.ECDSASignature(derRepresentation: XCTUnwrap(Data(hex: XCTUnwrap(c.assertion.signature))))
        let refAd = try XCTUnwrap(Data(hex: c.assertion.authenticatorData))
        XCTAssertTrue(pub.isValidSignature(ref, for: refAd + cdh))
        let a = try PwWebAuthn.assert(pk, rpId: "Example.com", clientDataHash: cdh, allowed: [pk.credentialIdData])
        XCTAssertEqual(hex(a.authenticatorData), c.assertion.authenticatorData)
        XCTAssertTrue(pub.isValidSignature(try P256.Signing.ECDSASignature(derRepresentation: a.signature), for: a.authenticatorData + cdh))

        // Never for another site or a passkey the site did not ask for.
        XCTAssertThrowsError(try PwWebAuthn.assert(pk, rpId: "evil.example", clientDataHash: cdh))
        XCTAssertThrowsError(try PwWebAuthn.assert(pk, rpId: pk.rpId, clientDataHash: cdh, allowed: [Data([1, 2, 3])]))
    }

    /// A passkey made on the phone: sealed to the vault (nothing in the clear), opened again with the vault's key.
    func testMakesAndSealsANewPasskey() throws {
        let c = try cases()
        let phone = try P256.KeyAgreement.PrivateKey(rawRepresentation: XCTUnwrap(Data(base64Encoded: c.phonePrivate)))
        let token = try Sealing.open(v: c.keep.v, epk: c.keep.epk, box: c.keep.box, recipient: phone.publicKey.x963Representation, .keep, person: c.person, vault: c.vault) { try phone.sharedSecretFromKeyAgreement(with: $0) }
        let vault = PwVault(slug: c.vault, name: "Passkeys", level: "approval", publicKey: c.publicKey, keep: c.keep, from: nil, items: [])
        let key = try PwCrypto.key(fromToken: String(decoding: token, as: UTF8.self), person: c.person, vault: vault)
        let pk = PwPasskey.make(rpId: "Login.Example.org", userName: "casey", userHandle: Data("handle".utf8))
        XCTAssertEqual(pk.rpId, "login.example.org")
        XCTAssertEqual(pk.credentialIdData.count, 16)
        let b = try PwPasskeySave.body(person: c.person, vault: vault, passkey: pk)
        let id = try XCTUnwrap(b["id"] as? String)
        XCTAssertEqual(b["kind"] as? String, "passkey")
        XCTAssertEqual(b["urls"] as? [String], ["https://login.example.org"])
        XCTAssertFalse(String(decoding: try JSONSerialization.data(withJSONObject: b), as: UTF8.self).contains(pk.key))
        let m = try XCTUnwrap((b["fields"] as? [String: [String: Any]])?["passkey"])
        let sealed = PwSealed(v: m["v"] as! Int, epk: m["epk"] as! String, box: m["box"] as! String, kid: m["kid"] as! String)
        XCTAssertEqual(try PwPasskey.parse(PwCrypto.open(sealed, key: key, person: c.person, vault: c.vault, item: id, field: "passkey")), pk)
        // A registration with it reads back as the same key.
        let reg = try PwWebAuthn.register(pk)
        XCTAssertEqual(reg.authenticatorData[32], 0x5D)
        XCTAssertEqual(reg.authenticatorData.count, 37 + 16 + 2 + 16 + 77)
    }
}
