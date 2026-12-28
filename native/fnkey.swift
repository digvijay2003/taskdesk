// Dreamshift key helper: watches the dictation key everywhere and pastes dictated text into the front app.
// Started by the Dreamshift app; talks over stdin/stdout, one line per message.
//   out: ready | noperm | down | up | other | esc | pasted | noaccess | focus text | focus none | focus unknown | learned <spec> | learn-timeout
//   in:  paste | focus (is a text box focused in the front app?) | keys <spec,spec,…> | learn | ask (the Input Monitoring prompt, only when the person asks for it)
// A spec names a key: "fn" (any keyboard that reports fn/🌐 to macOS), "key:<keycode>" (a modifier or F13–F20)
// "hid:<usagePage>:<usage>" (a raw HID button, for keyboards whose keys never become macOS key events)
// or "hidpp:<cid>" (a Logitech key read over HID++: the 🎤 Dictation key of MX Keys, only when chosen).
// Only modifier keys, F13–F20 and non-typing HID pages are ever looked at: typed text never passes through here.
// Watching keys needs "Input Monitoring", pasting needs "Accessibility" (System Settings › Privacy & Security).
import ApplicationServices
import Foundation
import IOKit.hid

setvbuf(stdout, nil, _IOLBF, 0)
func say(_ s: String) { print(s); fflush(stdout) }

let escKeyCode: Int64 = 53
// Modifier keycodes and their device-specific flag bit (left and right are separate).
let modifierMask: [Int64: UInt64] = [
  54: 0x10, 55: 0x08,  // right / left command
  56: 0x02, 60: 0x04,  // left / right shift
  58: 0x20, 61: 0x40,  // left / right option
  59: 0x01, 62: 0x2000,  // left / right control
  63: 0x800000,  // fn (maskSecondaryFn)
]
let extraKeys: Set<Int64> = [105, 107, 113, 106, 64, 79, 80, 90]  // F13–F20: never typed text

let dictationKey = "hidpp:259"  // Logitech control 0x0103 "Dictation" (MX Keys S: F5 🎤)
var triggers: Set<String> = ["fn"]
var active: String? = nil  // the trigger that is down
var learning: DispatchWorkItem? = nil
var tap: CFMachPort?
var signalSources: [DispatchSourceSignal] = []

func press(_ spec: String, _ down: Bool) {
  if let l = learning, down {
    l.cancel()
    learning = nil
    say("learned \(spec)")
    return
  }
  guard triggers.contains(spec) else {
    if down && active != nil { say("other") }  // another modifier with the trigger: a shortcut
    return
  }
  if down, active == nil {
    active = spec
    say("down")
  } else if !down, active == spec {
    active = nil
    say("up")
  }
}

func handle(_ type: CGEventType, _ event: CGEvent) {
  if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
    if let t = tap { CGEvent.tapEnable(tap: t, enable: true) }
    return
  }
  let code = event.getIntegerValueField(.keyboardEventKeycode)
  if type == .flagsChanged {
    guard let mask = modifierMask[code] else { return }
    let down = (event.flags.rawValue & mask) != 0
    press(code == 63 ? "fn" : "key:\(code)", down)
  } else if type == .keyDown || type == .keyUp {
    if extraKeys.contains(code) {
      if event.getIntegerValueField(.keyboardEventAutorepeat) == 0 { press("key:\(code)", type == .keyDown) }
      return
    }
    if type == .keyDown {
      if code == escKeyCode { say("esc") }
      if active != nil { say("other") }  // trigger + another key (fn + arrow, ⌥ + L, …): not dictation
    }
  }
}

func startTap() -> Bool {
  let mask = (1 << CGEventType.flagsChanged.rawValue) | (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.keyUp.rawValue)
  guard let t = CGEvent.tapCreate(
    tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
    eventsOfInterest: CGEventMask(mask),
    callback: { _, type, event, _ in
      handle(type, event)
      return Unmanaged.passUnretained(event)
    }, userInfo: nil)
  else { return false }
  tap = t
  let src = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, t, 0)
  CFRunLoopAddSource(CFRunLoopGetMain(), src, .commonModes)
  CGEvent.tapEnable(tap: t, enable: true)
  return true
}

// Raw HID: buttons that never become macOS key events (Apple's fn usage on other keyboards, vendor keys).
// The keyboard page (7: typed keys) is skipped, so this never sees text.
func startHID() {
  let manager = IOHIDManagerCreate(kCFAllocatorDefault, IOOptionBits(kIOHIDOptionsTypeNone))
  let match: [[String: Int]] = [
    [kIOHIDDeviceUsagePageKey: kHIDPage_GenericDesktop, kIOHIDDeviceUsageKey: kHIDUsage_GD_Keyboard],
    [kIOHIDDeviceUsagePageKey: kHIDPage_Consumer, kIOHIDDeviceUsageKey: kHIDUsage_Csmr_ConsumerControl],
    [kIOHIDDeviceUsagePageKey: 0xFF00], [kIOHIDDeviceUsagePageKey: 0xFF01],
  ]
  IOHIDManagerSetDeviceMatchingMultiple(manager, match as CFArray)
  IOHIDManagerRegisterInputValueCallback(manager, { _, _, _, value in
    let el = IOHIDValueGetElement(value)
    let page = Int(IOHIDElementGetUsagePage(el))
    let usage = Int(IOHIDElementGetUsage(el))
    if page == kHIDPage_KeyboardOrKeypad || page == kHIDPage_GenericDesktop || page == kHIDPage_LEDs { return }
    if usage == 0 || usage == 0xFFFFFFFF { return }
    if IOHIDElementGetLogicalMax(el) > 1 { return }  // only on/off buttons
    let spec = "hid:\(page):\(usage)"
    // The Apple fn usage also arrives as a flagsChanged event on keyboards macOS knows; the tap handles those.
    if spec == "hid:255:3" && triggers.contains("fn") && learning == nil {
      press("fn", IOHIDValueGetIntegerValue(value) != 0)
      return
    }
    press(spec, IOHIDValueGetIntegerValue(value) != 0)
  }, nil)
  IOHIDManagerScheduleWithRunLoop(manager, CFRunLoopGetMain(), CFRunLoopMode.defaultMode.rawValue)
  IOHIDManagerOpen(manager, IOOptionBits(kIOHIDOptionsTypeNone))
}


// Logitech HID++ 2.0 (Bolt / Unifying receivers and Bluetooth): the fn key of Logitech keyboards never leaves the
// keyboard, but the 🎤 Dictation key (control 0x0103) can be "diverted": the keyboard then reports press and release
// to the computer instead of acting itself. Logi Options+ often diverts it already; then we only listen. If nobody
// diverted it, we divert it while Dreamshift runs and give it back on exit. Runs on its own thread (requests block).
final class HIDPP {
  static let reprogControls: [UInt8] = [0x1B, 0x04]
  static let cid: UInt16 = 0x0103
  var dev: IOHIDDevice
  var reply: [UInt8] = []
  var index: [UInt8: UInt8] = [:]  // device number → feature index of 0x1B04
  var ours: Set<UInt8> = []  // devices we diverted (to undo on exit)
  var down: Set<UInt8> = []
  let buf = UnsafeMutablePointer<UInt8>.allocate(capacity: 64)

  init(_ d: IOHIDDevice) { dev = d }

  func send(_ d: UInt8, _ feat: UInt8, _ fn: UInt8, _ p: [UInt8] = [], wait: Double = 0.6) -> [UInt8]? {
    var out = [UInt8](repeating: 0, count: 20)
    out[0] = 0x11; out[1] = d; out[2] = feat; out[3] = (fn << 4) | 0x0B
    for (i, v) in p.enumerated() { out[4 + i] = v }
    reply = []
    guard IOHIDDeviceSetReport(dev, kIOHIDReportTypeOutput, 0x11, out, out.count) == kIOReturnSuccess else { return nil }
    let end = Date().addingTimeInterval(wait)
    while Date() < end {
      CFRunLoopRunInMode(.defaultMode, 0.01, true)
      let r = reply
      if r.count >= 5 && r[1] == d {
        if r[2] == feat && r[3] == out[3] { return r }
        if r[2] == 0xFF && r[3] == feat { return nil }  // error reply
      }
    }
    return nil
  }

  // Find the reprogrammable-controls feature and make sure the Dictation key is diverted.
  func setup(_ d: UInt8) {
    guard let f = send(d, 0, 0, HIDPP.reprogControls, wait: 0.4), f[4] != 0 else { return }
    let idx = f[4]
    let hi = UInt8(HIDPP.cid >> 8), lo = UInt8(HIDPP.cid & 0xFF)
    guard let rep = send(d, idx, 2, [hi, lo]) else { return }  // getCidReporting
    index[d] = idx
    if rep[6] & 0x01 == 0, send(d, idx, 3, [hi, lo, 0x03, 0, 0]) != nil { ours.insert(d) }  // divert, valid bit
    let who = ours.contains(d) ? "taskdesk" : "already"
    DispatchQueue.main.async { say("hidpp dev=\(d) dictation-key diverted=\(who)") }
    if ProcessInfo.processInfo.environment["TASKDESK_HIDPP_LIST"] != nil { list(d, idx) }
  }

  // Debug: print every reprogrammable control (cid, task id, flags) of a device.
  func list(_ d: UInt8, _ idx: UInt8) {
    guard let c = send(d, idx, 0) else { return }
    for i in 0..<c[4] {
      guard let r = send(d, idx, 1, [i]) else { continue }
      let cid = UInt16(r[4]) << 8 | UInt16(r[5]), tid = UInt16(r[6]) << 8 | UInt16(r[7])
      say(String(format: "control cid=0x%04X tid=0x%04X flags=0x%02X/0x%02X", cid, tid, r[8], r[13]))
    }
  }

  // The keyboard can lose the diversion (sleep, reconnect, switch of host): check it and divert again.
  func recheck() {
    let hi = UInt8(HIDPP.cid >> 8), lo = UInt8(HIDPP.cid & 0xFF)
    for (d, idx) in index where ours.contains(d) {
      guard let rep = send(d, idx, 2, [hi, lo], wait: 0.3), rep[6] & 0x01 == 0 else { continue }
      if send(d, idx, 3, [hi, lo, 0x03, 0, 0]) != nil { DispatchQueue.main.async { say("hidpp dev=\(d) dictation-key re-diverted") } }
    }
  }

  // Devices on this receiver or connection that are not set up yet (asleep at start, switched to another computer).
  func scan() { for d: UInt8 in 1...6 where index[d] == nil { setup(d) } }

  func restore() {
    for d in ours { if let idx = index[d] { _ = send(d, idx, 3, [UInt8(HIDPP.cid >> 8), UInt8(HIDPP.cid & 0xFF), 0x02, 0, 0], wait: 0.2) } }
  }

  func input(_ r: [UInt8]) {
    reply = r
    guard r.count >= 7 else { return }
    let d = r[1]
    if r[2] == 0x41 && r[0] == 0x10 {  // a device (re)connected: its diversion is gone
      DispatchQueue.main.async { say("hidpp dev=\(d) connect=\(r[4] & 0x40 == 0)") }
      if r[4] & 0x40 == 0 { DispatchQueue.global().asyncAfter(deadline: .now() + 0.8) { HIDPP.thread?.perform { self.setup(d) } } }
      return
    }
    guard let idx = index[d], r[0] == 0x11, r[2] == idx, r[3] == 0x00 else { return }  // diverted-buttons event
    var pressed = false
    var i = 4
    while i + 1 < r.count { if UInt16(r[i]) << 8 | UInt16(r[i + 1]) == HIDPP.cid { pressed = true }; i += 2 }
    if pressed == down.contains(d) { return }
    if pressed { down.insert(d) } else { down.remove(d) }
    if !pressed { HIDPPThread.later { self.recheck() } }  // fast presses must never fall back to macOS dictation
    DispatchQueue.main.async { press(dictationKey, pressed) }
  }

  static var all: [HIDPP] = []
  static var thread: HIDPPThread?
}

final class HIDPPThread: Thread {
  static var reportedNone = false
  var loop: CFRunLoop?
  let ready = DispatchSemaphore(value: 0)
  override func main() {
    loop = CFRunLoopGetCurrent()
    let mgr = IOHIDManagerCreate(kCFAllocatorDefault, 0)
    IOHIDManagerSetDeviceMatching(mgr, [kIOHIDVendorIDKey: 0x46d, kIOHIDPrimaryUsagePageKey: 0xFF00] as CFDictionary)
    IOHIDManagerRegisterDeviceMatchingCallback(mgr, { _, _, _, device in
      let opened = IOHIDDeviceOpen(device, 0)
      guard opened == kIOReturnSuccess else { return DispatchQueue.main.async { say("hidpp device-open=\(opened)") } }
      let h = HIDPP(device)
      HIDPP.all.append(h)
      IOHIDDeviceRegisterInputReportCallback(device, h.buf, 64, { ctx, _, _, _, _, rep, len in
        let h = Unmanaged<HIDPP>.fromOpaque(ctx!).takeUnretainedValue()
        h.input(Array(UnsafeBufferPointer(start: rep, count: len)))
      }, Unmanaged.passUnretained(h).toOpaque())
      IOHIDDeviceScheduleWithRunLoop(device, CFRunLoopGetCurrent(), CFRunLoopMode.defaultMode.rawValue)
      HIDPPThread.later { h.scan() }
    }, nil)
    IOHIDManagerScheduleWithRunLoop(mgr, CFRunLoopGetCurrent(), CFRunLoopMode.defaultMode.rawValue)
    let res = IOHIDManagerOpen(mgr, 0)
    if res != kIOReturnSuccess { DispatchQueue.main.async { say("hidpp open=\(res)") } }
    // A keyboard that slept at start gets its Dictation key diverted when it wakes: look again every 10 s.
    Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { _ in
      for h in HIDPP.all { h.scan(); h.recheck() }
      if HIDPP.all.isEmpty != HIDPPThread.reportedNone { HIDPPThread.reportedNone = HIDPP.all.isEmpty; if HIDPP.all.isEmpty { DispatchQueue.main.async { say("hidpp none") } } }
    }
    ready.signal()
    CFRunLoopRun()
  }
  // Run outside the current callback, on this thread.
  static func later(_ f: @escaping () -> Void) {
    guard let l = HIDPP.thread?.loop else { return }
    CFRunLoopPerformBlock(l, CFRunLoopMode.defaultMode.rawValue, f)
    CFRunLoopWakeUp(l)
  }
  func perform(_ f: @escaping () -> Void) { HIDPPThread.later(f) }
}

func startHIDPP() {
  let t = HIDPPThread()
  HIDPP.thread = t
  t.start()
  t.ready.wait()
}

// Give the Dictation key back to the keyboard (only where we took it).
func stopHIDPP() {
  let done = DispatchSemaphore(value: 0)
  guard HIDPP.thread?.loop != nil else { return }
  HIDPPThread.later { for h in HIDPP.all { h.restore() }; done.signal() }
  _ = done.wait(timeout: .now() + 1.5)
}

func paste() {
  let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
  guard AXIsProcessTrustedWithOptions(opts) else { say("noaccess"); return }
  let src = CGEventSource(stateID: .combinedSessionState)
  let v: CGKeyCode = 9
  let down = CGEvent(keyboardEventSource: src, virtualKey: v, keyDown: true)
  let up = CGEvent(keyboardEventSource: src, virtualKey: v, keyDown: false)
  down?.flags = .maskCommand
  up?.flags = .maskCommand
  down?.post(tap: .cgSessionEventTap)
  up?.post(tap: .cgSessionEventTap)
  say("pasted")
}

// Is a text box focused in the front app? "unknown" without Accessibility or when the app does not say.
func focusKind() {
  guard AXIsProcessTrusted() else { say("focus unknown"); return }
  let sys = AXUIElementCreateSystemWide()
  var ref: CFTypeRef?
  guard AXUIElementCopyAttributeValue(sys, kAXFocusedUIElementAttribute as CFString, &ref) == .success, let el = ref else { say("focus unknown"); return }
  let e = el as! AXUIElement
  var role: CFTypeRef?
  AXUIElementCopyAttributeValue(e, kAXRoleAttribute as CFString, &role)
  let r = (role as? String) ?? ""
  if ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"].contains(r) { say("focus text"); return }
  var settable: DarwinBoolean = false
  if AXUIElementIsAttributeSettable(e, kAXSelectedTextAttribute as CFString, &settable) == .success, settable.boolValue { say("focus text"); return }
  say(r.isEmpty ? "focus unknown" : "focus none")
}

var hidStarted = false

func command(_ line: Substring) {
  if line == "paste" { paste() }
  else if line == "focus" { focusKind() }
  else if line == "ask" { _ = CGRequestListenEventAccess() }  // the Input Monitoring prompt, once; the person asked
  else if line == "learn" {
    learning?.cancel()
    let w = DispatchWorkItem { learning = nil; say("learn-timeout") }
    learning = w
    DispatchQueue.main.asyncAfter(deadline: .now() + 10, execute: w)
  } else if line.hasPrefix("keys ") {
    // fn is a trigger only when the app sends it (View › Dictation › Hold fn / 🌐 to Dictate).
    triggers = Set(line.dropFirst(5).split(separator: ",").map { String($0).trimmingCharacters(in: .whitespaces) })
    active = nil
    // The 🎤 key also sends the macOS dictation key, so it is used only when chosen: then divert it over HID++.
    if triggers.contains(dictationKey) && HIDPP.thread == nil { startHIDPP() }
  }
}

// Commands from the app.
FileHandle.standardInput.readabilityHandler = { h in
  let data = h.availableData
  if data.isEmpty { stopHIDPP(); exit(0) }  // the app quit
  for line in String(decoding: data, as: UTF8.self).split(separator: "\n") {
    DispatchQueue.main.async { command(line) }
  }
}

for sig in [SIGTERM, SIGINT] {
  signal(sig, SIG_IGN)
  let s = DispatchSource.makeSignalSource(signal: sig, queue: .main)
  s.setEventHandler { stopHIDPP(); exit(0) }
  s.resume()
  signalSources.append(s)
}
// Only Input Monitoring is looked at here. Accessibility is checked only when the person dictates (paste, focus):
// AXIsProcessTrusted() alone adds Dreamshift to the Accessibility list, switched off, without a prompt (#1426).
say("perm listen=\(CGPreflightListenEventAccess())")
// Nothing here asks macOS for a permission by itself: the keyboard (HID) and the event tap open only once Input
// Monitoring is on, so a fresh start shows no anonymous "receive keystrokes" prompt. The prompt comes only when the
// person asks for dictation ("ask" from the app: the permissions screen or View › Dictation), with the reason on screen.
// A listen-only tap is created also without Input Monitoring, but then it gets no events: check the permission itself.
func listen() -> Bool {
  guard CGPreflightListenEventAccess() else { return false }
  if !hidStarted { hidStarted = true; startHID() }
  return tap != nil || startTap()
}
if listen() {
  say("ready")
} else {
  say("noperm")
  Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { timer in
    if listen() {
      timer.invalidate()
      say("ready")
    }
  }
}
CFRunLoopRun()
