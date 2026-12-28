// Dreamshift logins key: this Mac's key for website logins on request (docs/logins.md, "On the Mac"). A P-256 key made
// in the Secure Enclave with an access control that needs Touch ID (or the Mac's password) for every use; it cannot
// be exported. The key file holds only the Enclave's wrapped blob (useless on any other Mac) and the public key.
// Started by the service (server/loginsmac.ts).
//
// Bound to the signed helper (docs/logins.md, "Bound to the signed helper"): the released helper is a small app bundle,
// TaskdeskLogins.app, signed with Dreamshift's Developer ID and a provisioning profile that grants it one keychain access
// group (`keychain-access-groups`, scripts/mac-sign.mjs). With that entitlement the Enclave's blob lives in the data
// protection keychain in that group, not in the key file, so no other program on this Mac can load the key, even one
// running as the same user: an agent can only start this signed helper, which shows its dialog and needs the finger.
// The key file then holds {v: 2, publicKey, bound: true}. A helper built on this Mac (install.sh without the signed
// copy) has no such entitlement: it keeps the blob in the key file (v 1, `bound` false) and approvals on the computer
// need the Computer guard (server/loginsonmac.ts).
//
//   taskdesk-logins pubkey --file F    {"publicKey":"…","bound":bool,"canBind":bool} or {"publicKey":null,…}
//   taskdesk-logins key --file F [--rebind]
//                                      makes the key if there is none, prints {"publicKey":"…","bound":bool} (for the
//                                      pairing with the iPhone, whose one code covers this key: server/macguardsig.ts
//                                      pairCode). --rebind: a signed helper replaces a key of before (v 1) with a
//                                      bound one (the person's "Set up again"; the old key's copies go).
//   taskdesk-logins open --file F      stdin {title, info, person, purpose?, sealed: {vault: {v, epk, box, kid}}}:
//                                      shows the request, asks for Touch ID, opens each sealed token (ECIES as
//                                      server/sealed.ts: ECDH, HKDF-SHA256 salt "taskdesk-logins/v1", AES-256-GCM, the
//                                      AAD names the purpose, person and vault) and prints
//                                      {"ok":true,"tokens":{vault: token}}, else {"ok":false}. Purpose "release" (the
//                                      default): an approval hands the token to Dreamshift. "keep": this computer's own
//                                      copy of a vault, opened only to seal it to the linked phone right here
//                                      (server/loginsmac.ts shareHere); a box of one purpose never opens as the other.
//                                      With `keep: {vault: box}` (a sealed connector's sign-in) the same Touch ID also
//                                      opens those "keep" boxes and prints them as `kept`.
//   taskdesk-logins confirm --file F   stdin {title, info}: shows it, asks for Touch ID, prints {"ok":true|false}
//   taskdesk-logins token-put --file F stdin {name, token}: keeps an item vault's 1Password token in the login
//                                      Keychain (service dev.taskdesk.logins); only this helper reads it without a
//                                      prompt (the Keychain asks the person for any other program, e.g. `security`)
//   taskdesk-logins token-get --file F stdin {name}: prints {"ok":true,"token":"…"} (to the service only)
//   taskdesk-logins token-del --file F stdin {name}
//
// The decision happens here: without the person's finger (or password) the Secure Enclave opens nothing.
import AppKit
import CryptoKit
import Foundation
import LocalAuthentication
import Security

setvbuf(stdout, nil, _IOLBF, 0)
signal(SIGTERM) { _ in
  print("{\"ok\":false}")
  exit(0)
}

/// The AAD of a token sealed to this computer (server/sealed.ts aadFor(purpose, …)): "release" for an approval, "keep"
/// for this computer's own copy. A box opens only for the purpose it was sealed for.
func sealAAD(_ purpose: String, person: String, vault: String) -> Data {
  Data("taskdesk-seal/v2\n\(purpose)\n\(person)\n\(vault)".utf8)
}

func emit(_ o: [String: Any]) {
  let d = (try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])) ?? Data("{\"ok\":false}".utf8)
  print(String(data: d, encoding: .utf8) ?? "{\"ok\":false}")
}
func fail(_ why: String) -> Never {
  emit(["ok": false, "error": why])
  exit(0)
}

var cmd = ""
var file = NSString(string: "~/.taskdesk/logins-key.json").expandingTildeInPath
var rebind = false
var args = CommandLine.arguments.dropFirst().makeIterator()
while let a = args.next() {
  switch a {
  case "--file": file = args.next() ?? file
  case "--rebind": rebind = true
  default: if cmd.isEmpty { cmd = a }
  }
}

/// v 1: the blob in the file (a helper built on this Mac). v 2: the blob in the keychain group, `bound` (signed helper).
struct KeyFile: Codable { var v: Int; var publicKey: String; var blob: String?; var bound: Bool? }
/// The key with its blob, wherever the blob lives.
struct Key { var publicKey: String; var blob: Data; var bound: Bool }

/// The keychain access group this helper's signature grants (TEAM.dev.taskdesk.logins), nil for a helper without the
/// entitlement (built on this Mac, or ad hoc signed).
let accessGroup: String? = {
  guard let task = SecTaskCreateFromSelf(nil),
    let v = SecTaskCopyValueForEntitlement(task, "keychain-access-groups" as CFString, nil) as? [String]
  else { return nil }
  return v.first { $0.hasSuffix(".dev.taskdesk.logins") }
}()

func blobQuery(_ group: String) -> [String: Any] {
  [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "dev.taskdesk.logins.key", kSecAttrAccount as String: "secure-enclave",
   kSecAttrAccessGroup as String: group, kSecUseDataProtectionKeychain as String: true]
}

func readFile() -> KeyFile? {
  guard let d = FileManager.default.contents(atPath: file), let k = try? JSONDecoder().decode(KeyFile.self, from: d) else { return nil }
  return k
}

/// The key, nil when there is none. A bound key this helper cannot reach (a helper built on this Mac, or another
/// team's) fails: it must never be replaced by a key of less worth without the person's "Set up again".
func readKey() -> Key? {
  guard let k = readFile() else { return nil }
  if k.v == 1, let b = k.blob, let blob = Data(base64Encoded: b) { return Key(publicKey: k.publicKey, blob: blob, bound: false) }
  guard k.v == 2, k.bound == true else { return nil }
  guard let group = accessGroup else { fail("This computer's logins key is bound to Dreamshift's signed helper, and this helper is not that one. Update Dreamshift (scripts/install.sh fetches the signed helper).") }
  var q = blobQuery(group)
  q[kSecReturnData as String] = true
  q[kSecMatchLimit as String] = kSecMatchLimitOne
  var out: CFTypeRef?
  guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let blob = out as? Data else { fail("The bound logins key is missing from the keychain: set this computer up again (Settings › Passwords and keys › Your devices › Computers).") }
  return Key(publicKey: k.publicKey, blob: blob, bound: true)
}

func writeFile(_ kf: KeyFile) {
  let dir = (file as NSString).deletingLastPathComponent
  try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
  let tmp = file + ".tmp"
  guard let data = try? JSONEncoder().encode(kf), FileManager.default.createFile(atPath: tmp, contents: data, attributes: [.posixPermissions: 0o600]) else { fail("The key file could not be written.") }
  guard rename(tmp, file) == 0 else { fail("The key file could not be written.") }
}

/// A new key: bound when this helper has the keychain group, else in the file as before.
func makeKey() -> Key {
  guard SecureEnclave.isAvailable else { fail("This Mac has no Secure Enclave.") }
  var err: Unmanaged<CFError>?
  guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], &err) else { fail("No access control.") }
  guard let k = try? SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access) else { fail("The Secure Enclave did not make a key.") }
  let pub = k.publicKey.x963Representation.base64EncodedString()
  if let group = accessGroup {
    let base = blobQuery(group)
    SecItemDelete(base as CFDictionary)
    var add = base
    add[kSecValueData as String] = k.dataRepresentation
    add[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    add[kSecAttrLabel as String] = "Dreamshift: this computer's logins key (Secure Enclave)"
    let st = SecItemAdd(add as CFDictionary, nil)
    guard st == errSecSuccess else { fail("The keychain refused the logins key (\(st)).") }
    writeFile(KeyFile(v: 2, publicKey: pub, blob: nil, bound: true))
    return Key(publicKey: pub, blob: k.dataRepresentation, bound: true)
  }
  writeFile(KeyFile(v: 1, publicKey: pub, blob: k.dataRepresentation.base64EncodedString(), bound: nil))
  return Key(publicKey: pub, blob: k.dataRepresentation, bound: false)
}

/// Leaves the application name to the system and keeps the request details in its authentication prompt.
func touchReason(_ title: String, _ info: String, fallback: String) -> String {
  var head = title.trimmingCharacters(in: .whitespacesAndNewlines)
  if head.hasPrefix("Dreamshift: ") { head = String(head.dropFirst("Dreamshift: ".count)) }
  if head.hasSuffix("?") { head = String(head.dropLast()) }
  if let first = head.first { head = first.lowercased() + String(head.dropFirst()) }
  if head.hasPrefix("login for ") { head = "approve " + head }
  let summary = head.isEmpty ? fallback : head
  var details = info.trimmingCharacters(in: .whitespacesAndNewlines)
  if details.count > 600 { details = String(details.prefix(600)) + "…" }
  // macOS ends the sheet's text with a period of its own.
  while details.hasSuffix(".") { details.removeLast() }
  return details.isEmpty ? summary : "\(summary)\n\n\(details)"
}

/// Shows macOS's native Touch ID (or Mac password) sheet directly — no extra pre-dialog click.
/// Returns the authenticated LAContext on success, or nil on Deny / Cancel / failure.
/// The sheet's own words (its frame and Use Password…) follow the computer's language; Deny does too.
let denyTitle = Locale.preferredLanguages.first?.lowercased().hasPrefix("de") == true ? "Ablehnen" : "Deny"

func approve(_ title: String, _ info: String, fallback: String, cancelTitle: String = denyTitle) -> LAContext? {
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  app.activate(ignoringOtherApps: true)
  let reason = touchReason(title, info, fallback: fallback)
  let ctx = LAContext()
  ctx.localizedCancelTitle = cancelTitle
  var result: Bool?
  ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, _ in
    DispatchQueue.main.async { result = ok }
  }
  while result == nil { RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }
  return result == true ? ctx : nil
}

switch cmd {
case "pubkey":
  // Only the file: no keychain read (that is for a use of the key).
  let k = readFile()
  let has = k != nil && (k!.v == 1 || (k!.v == 2 && k!.bound == true))
  emit(["publicKey": has ? k!.publicKey : NSNull(), "bound": has && k!.v == 2, "canBind": accessGroup != nil, "keep": true])

case "key":
  var k = readKey()
  if let old = k, !old.bound, rebind, accessGroup != nil { k = nil }
  let key = k ?? makeKey()
  emit(["ok": true, "publicKey": key.publicKey, "bound": key.bound])

case "open":
  struct Sealed: Decodable { var v: Int; var epk: String; var box: String; var kid: String }
  // keep: a sealed connector's sign-in vault (and where it moves), opened for this computer's own use in the same
  // Touch ID: its key never leaves the Mac's service (server/loginsmac.ts, electron/connmint.cjs).
  struct Req: Decodable { var title: String; var info: String; var person: String; var purpose: String?; var sealed: [String: Sealed]; var keep: [String: Sealed]? }
  let input = FileHandle.standardInput.readDataToEndOfFile()
  guard input.count < 200_000, let req = try? JSONDecoder().decode(Req.self, from: input), !req.sealed.isEmpty || !(req.keep ?? [:]).isEmpty else { fail("Bad request.") }
  let purpose = req.purpose ?? "release"
  guard purpose == "release" || purpose == "keep" else { fail("Bad purpose.") }
  guard let k = readKey() else { fail("This computer has no logins key: set it up in Dreamshift (Settings › Passwords and keys › Your devices › Computers).") }
  let blob = k.blob
  let fallback = purpose == "keep" ? "give your linked phone these Dreamshift vaults" : "approve this request for a Dreamshift agent"
  guard let ctx = approve(req.title, req.info, fallback: fallback, cancelTitle: purpose == "keep" ? "Cancel" : denyTitle) else { emit(["ok": false]); exit(0) }
  guard let priv = try? SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: blob, authenticationContext: ctx) else { fail("The Secure Enclave key did not open.") }
  func openAll(_ boxes: [String: Sealed], _ purpose: String) -> [String: String] {
    var tokens: [String: String] = [:]
    for (vault, s) in boxes {
      guard s.v == 2, !(req.person + vault).contains(where: \.isNewline), let epkData = Data(base64Encoded: s.epk), let boxData = Data(base64Encoded: s.box),
        let epk = try? P256.KeyAgreement.PublicKey(x963Representation: epkData),
        let shared = try? priv.sharedSecretFromKeyAgreement(with: epk)
      else { continue }
      let key = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: Data("taskdesk-logins/v1".utf8), sharedInfo: epkData + priv.publicKey.x963Representation, outputByteCount: 32)
      guard let box = try? AES.GCM.SealedBox(combined: boxData),
        let plain = try? AES.GCM.open(box, using: key, authenticating: sealAAD(purpose, person: req.person, vault: vault)),
        let token = String(data: plain, encoding: .utf8)
      else { continue }
      tokens[vault] = token
    }
    return tokens
  }
  var out: [String: Any] = ["ok": true, "tokens": openAll(req.sealed, purpose)]
  if let keep = req.keep, !keep.isEmpty, purpose == "release" { out["kept"] = openAll(keep, "keep") }
  emit(out)

case "confirm":
  // One item per approval (server/macitemlogins.ts): only the person's yes with Touch ID; the Mac reads or changes
  // the item itself afterwards with its own token. No key is opened here.
  struct Ask: Decodable { var title: String; var info: String }
  let input = FileHandle.standardInput.readDataToEndOfFile()
  guard input.count < 200_000, let ask = try? JSONDecoder().decode(Ask.self, from: input) else { fail("Bad request.") }
  emit(["ok": approve(ask.title, ask.info, fallback: "approve this for a Dreamshift agent") != nil])

case "token-put", "token-get", "token-del":
  struct T: Decodable { var name: String; var token: String? }
  let input = FileHandle.standardInput.readDataToEndOfFile()
  guard input.count < 20_000, let t = try? JSONDecoder().decode(T.self, from: input), !t.name.isEmpty, t.name.count < 200 else { fail("Bad request.") }
  let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "dev.taskdesk.logins", kSecAttrAccount as String: t.name]
  if cmd == "token-get" {
    var q = base
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data, let token = String(data: d, encoding: .utf8) else { fail("No token for \(t.name) in the Keychain.") }
    emit(["ok": true, "token": token])
  } else {
    SecItemDelete(base as CFDictionary)
    if cmd == "token-put" {
      guard let token = t.token, !token.isEmpty, token.count < 10_000 else { fail("No token.") }
      var add = base
      add[kSecValueData as String] = Data(token.utf8)
      add[kSecAttrLabel as String] = "Dreamshift: 1Password token for \(t.name)"
      let st = SecItemAdd(add as CFDictionary, nil)
      guard st == errSecSuccess else { fail("The Keychain refused the token (\(st)).") }
    }
    emit(["ok": true])
  }

default:
  fail("Usage: taskdesk-logins pubkey|key [--rebind]|open|confirm|token-put|token-get|token-del --file F")
}
