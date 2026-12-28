import CryptoKit
import XCTest
@testable import Dreamshift

/// The phone's half of server/sealed.ts: every box of server/sealed.cases.json (made by the server's own code,
/// scripts/sealed-cases.ts) opens here for its own purpose, person and vault only (docs/logins.md, "Sealed tokens").
final class SealingTests: XCTestCase {
    struct Cases: Decodable { var d: String; var publicKey: String; var boxes: [Box]; var legacy: Legacy }
    struct Box: Decodable { var purpose: String; var person: String; var vault: String; var plain: String; var aad: String; var sealed: SealedToken }
    struct Legacy: Decodable { var person: String; var vault: String; var sealed: SealedToken }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: SealingTests.self).url(forResource: "sealed.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    private func key(_ c: Cases) throws -> P256.KeyAgreement.PrivateKey {
        var raw = Data()
        var hex = Substring(c.d)
        while !hex.isEmpty { raw.append(UInt8(hex.prefix(2), radix: 16)!); hex = hex.dropFirst(2) }
        return try P256.KeyAgreement.PrivateKey(rawRepresentation: raw)
    }

    private func open(_ s: SealedToken, _ purpose: SealPurpose, _ person: String, _ vault: String, _ k: P256.KeyAgreement.PrivateKey) throws -> String {
        let d = try Sealing.open(v: s.v, epk: s.epk, box: s.box, recipient: k.publicKey.x963Representation, purpose, person: person, vault: vault) { try k.sharedSecretFromKeyAgreement(with: $0) }
        return String(decoding: d, as: UTF8.self)
    }

    func testServerBoxesOpenForTheirOwnPurposeOnly() throws {
        let c = try cases()
        let k = try key(c)
        XCTAssertEqual(k.publicKey.x963Representation.base64EncodedString(), c.publicKey)
        XCTAssertEqual(c.boxes.count, 4)
        for b in c.boxes {
            let p = try XCTUnwrap(SealPurpose(rawValue: b.purpose))
            XCTAssertEqual(try Sealing.aad(p, person: b.person, vault: b.vault), Data(b.aad.utf8))
            XCTAssertEqual(try open(b.sealed, p, b.person, b.vault, k), b.plain)
            for o in SealPurpose.allCases where o != p {
                XCTAssertThrowsError(try open(b.sealed, o, b.person, b.vault, k), "\(p) box opened as \(o)")
            }
            XCTAssertThrowsError(try open(b.sealed, p, "td-bob", b.vault, k))
            XCTAssertThrowsError(try open(b.sealed, p, b.person, "work", k))
        }
    }

    func testOldBoxesAreRefused() throws {
        let c = try cases()
        let k = try key(c)
        for p in SealPurpose.allCases {
            XCTAssertThrowsError(try open(c.legacy.sealed, p, c.legacy.person, c.legacy.vault, k))
            // Also read as if it were v 2: the old AAD has no purpose, so it never matches.
            var s = c.legacy.sealed
            s.v = Sealing.version
            XCTAssertThrowsError(try open(s, p, c.legacy.person, c.legacy.vault, k))
        }
    }

    func testRoundTripAndLineBreaks() throws {
        let k = P256.KeyAgreement.PrivateKey()
        let s = try Sealing.seal(Data("ops_secret".utf8), to: k.publicKey, .keep, person: "td-alice", vault: "privat")
        let box = SealedToken(v: Sealing.version, epk: s.epk.base64EncodedString(), box: s.box.base64EncodedString(), kid: "")
        XCTAssertEqual(try open(box, .keep, "td-alice", "privat", k), "ops_secret")
        // A phone-only token is never an on-request one to hand out.
        XCTAssertThrowsError(try open(box, .release, "td-alice", "privat", k))
        XCTAssertThrowsError(try Sealing.aad(.release, person: "td-alice\nkeep", vault: "privat"))
        XCTAssertThrowsError(try Sealing.aad(.release, person: "td-alice", vault: "privat\r"))
    }
}
