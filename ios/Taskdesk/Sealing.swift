import CryptoKit
import Foundation

/// What a sealed vault token is for (server/sealed.ts `SealPurpose`, docs/logins.md "Sealed tokens"). The purpose is
/// part of the box's AAD, so a box opens only for the use it was sealed for:
/// - `release`: an on-request vault's token. Opened after Face ID for one approval and handed to Dreamshift for that
///   request (the server's `sealed` of a request vault; resealed to the paired Mac's key for the same purpose).
/// - `keep`: this phone's own read+write token of an item or free vault. Opened only to read, list or change 1Password
///   here; it never leaves the phone.
/// Without it a broken-into server could call an item vault "on request" and hand the phone its own `keep` box as the
/// token to release.
enum SealPurpose: String, CaseIterable { case release, keep }

/// The ECIES of server/sealed.ts, the same on every device: an ephemeral P-256 key, ECDH with the recipient's key,
/// HKDF-SHA256 (salt "taskdesk-logins/v1", info = ephemeral key ‖ recipient key, 32 bytes), AES-256-GCM with the AAD
/// "taskdesk-seal/v2\n<purpose>\n<person>\n<vault>"; the box is nonce ‖ ciphertext ‖ tag, `v` 2. Pure, so the tests
/// open the server's own boxes (server/sealed.cases.json) with a software key; the phone's key stays in the Secure
/// Enclave (`LoginsKey`), passed in as `agree`.
enum Sealing {
    static let version = 2
    private static let salt = Data("taskdesk-logins/v1".utf8)

    enum Failure: LocalizedError {
        case badField, oldBox, damaged
        var errorDescription: String? {
            switch self {
            case .badField: return tr("A sealed token names a person or vault with a line break.")
            case .oldBox: return tr("A sealed token was made by an older Dreamshift. Set the vault up again.")
            case .damaged: return tr("A sealed token is damaged.")
            }
        }
    }

    /// The AAD: binds a box to its purpose, the person and the vault (sealed.ts aadFor).
    static func aad(_ purpose: SealPurpose, person: String, vault: String) throws -> Data {
        // A line break in a field could make two different triples give the same text.
        guard !person.contains(where: \.isNewline), !vault.contains(where: \.isNewline) else { throw Failure.badField }
        return Data("taskdesk-seal/v2\n\(purpose.rawValue)\n\(person)\n\(vault)".utf8)
    }

    private static func key(_ shared: SharedSecret, epk: Data, recipient: Data) -> SymmetricKey {
        shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: salt, sharedInfo: epk + recipient, outputByteCount: 32)
    }

    /// Seals `plain` to `recipient` (x9.63). Returns the ephemeral public key and the combined box.
    static func seal(_ plain: Data, to recipient: P256.KeyAgreement.PublicKey, _ purpose: SealPurpose, person: String, vault: String) throws -> (epk: Data, box: Data) {
        try sealRaw(plain, to: recipient, aad: try aad(purpose, person: person, vault: vault))
    }

    /// The same ECIES with any AAD: the fields of Dreamshift's own vaults (PasswordShared.swift `PwCrypto`).
    static func sealRaw(_ plain: Data, to recipient: P256.KeyAgreement.PublicKey, aad: Data) throws -> (epk: Data, box: Data) {
        let eph = P256.KeyAgreement.PrivateKey()
        let epk = eph.publicKey.x963Representation
        let k = key(try eph.sharedSecretFromKeyAgreement(with: recipient), epk: epk, recipient: recipient.x963Representation)
        guard let combined = try AES.GCM.seal(plain, using: k, authenticating: aad).combined else { throw Failure.damaged }
        return (epk, combined)
    }

    /// Opens a box sealed to `recipient` (x9.63 of the key `agree` uses) for exactly this purpose, person and vault.
    /// Throws a CryptoKitError when the box was made for anything else.
    static func open(v: Int, epk: String, box: String, recipient: Data, _ purpose: SealPurpose, person: String, vault: String, agree: (P256.KeyAgreement.PublicKey) throws -> SharedSecret) throws -> Data {
        try openRaw(v: v, epk: epk, box: box, recipient: recipient, aad: try aad(purpose, person: person, vault: vault), agree: agree)
    }

    /// The same with any AAD (PasswordShared.swift `PwCrypto`).
    static func openRaw(v: Int, epk: String, box: String, recipient: Data, aad: Data, agree: (P256.KeyAgreement.PublicKey) throws -> SharedSecret) throws -> Data {
        guard v == version else { throw Failure.oldBox }
        guard let epkData = Data(base64Encoded: epk), let boxData = Data(base64Encoded: box) else { throw Failure.damaged }
        let shared = try agree(try P256.KeyAgreement.PublicKey(x963Representation: epkData))
        let sealed = try AES.GCM.SealedBox(combined: boxData)
        return try AES.GCM.open(sealed, using: key(shared, epk: epkData, recipient: recipient), authenticating: aad)
    }
}
