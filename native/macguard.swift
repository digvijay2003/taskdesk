// Dreamshift Mac guard helper: asks the person at this Mac to approve a request of the Dreamshift server, with Touch ID
// (or the Mac's password). Started by the service (server/macguardmac.ts), one request at a time; SIGTERM closes it.
//
//   taskdesk-guard --title T --info I [--window M]     a Mac request: macOS's Touch ID sheet at once, for M minutes
//                                                      (0 = this step only; the computer's own setting)
//   taskdesk-guard --title T --info I --confirm B      a step of the person here (the Mac guard on or off, forget
//                                                      the iPhone): native confirmation with Touch ID
//
// Prints one JSON line: {"ok":true,"minutes":M} or {"ok":false}. The decision happens here,
// on this Mac: the server only learns the answer, it cannot make one.
import AppKit
import Foundation
import LocalAuthentication

setvbuf(stdout, nil, _IOLBF, 0)
signal(SIGTERM) { _ in
  print("{\"ok\":false}")
  exit(0)
}

var title = "Dreamshift"
var info = ""
var window = 120
var confirm: String?
var args = CommandLine.arguments.dropFirst().makeIterator()
while let a = args.next() {
  switch a {
  case "--title": title = args.next() ?? title
  case "--info": info = args.next() ?? info
  case "--window": window = Int(args.next() ?? "") ?? window
  case "--confirm": confirm = args.next()
  default: break
  }
}

let windows: [(minutes: Int, label: String)] = [
  (0, "Only this step"), (15, "15 minutes"), (60, "1 hour"), (120, "2 hours"), (240, "4 hours"), (480, "8 hours"), (1440, "24 hours"),
]

func done(_ ok: Bool, _ minutes: Int? = nil) -> Never {
  if ok, let minutes { print("{\"ok\":true,\"minutes\":\(minutes)}") } else { print(ok ? "{\"ok\":true}" : "{\"ok\":false}") }
  exit(0)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.activate(ignoringOtherApps: true)

if confirm != nil {
  let step = title.replacingOccurrences(of: "Dreamshift: ", with: "").trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "?")))
  let action = step.isEmpty ? "confirm this change" : step.prefix(1).lowercased() + String(step.dropFirst())
  var text = info.trimmingCharacters(in: .whitespacesAndNewlines)
  while text.hasSuffix(".") { text.removeLast() }
  let reason = text.isEmpty ? action : "\(action)\n\n\(text)"
  done(authenticate(reason, cancelTitle: "Cancel"))
}

// A Mac request: straight to macOS's own Touch ID sheet, no window of ours first. How long one approval lasts is this
// computer's setting (Settings › Your computer › Approve commands first › One approval lasts), named in the sheet.
// macOS writes the sheet's frame ("“taskdesk-guard” wants to …") in the computer's language and sets all of it in bold,
// so the first line finishes that sentence in the same language and stays short: the command and the task follow.
let choice = windows.first { $0.minutes == window } ?? windows[3]
let german = Locale.preferredLanguages.first?.lowercased().hasPrefix("de") == true
let hours = choice.minutes >= 60 ? "\(choice.minutes / 60) h" : "\(choice.minutes) min"
let summary = choice.minutes == 0
  ? (german ? "diesen Schritt auf diesem Computer ausführen" : "run this step on this computer")
  : (german ? "für alle Aufgaben \(hours) lang Befehle auf diesem Computer ausführen" : "run commands for every task on this computer for \(hours)")
let details = info.trimmingCharacters(in: .whitespacesAndNewlines)
var short = details.count > 400 ? String(details.prefix(400)) + "…" : details
// macOS ends the sheet's text with a period of its own.
while short.hasSuffix(".") { short.removeLast() }
done(authenticate(short.isEmpty ? summary : "\(summary)\n\n\(short)", cancelTitle: german ? "Ablehnen" : "Deny"), choice.minutes)

func authenticate(_ reason: String, cancelTitle: String) -> Bool {
  let ctx = LAContext()
  ctx.localizedCancelTitle = cancelTitle
  var result: Bool?
  ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, _ in
    DispatchQueue.main.async { result = ok }
  }
  while result == nil { RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }
  return result == true
}
