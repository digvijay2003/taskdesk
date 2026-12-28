import Foundation
import os
import QuartzCore
import UIKit

/// Typing harness for CI (TypingPerfTests, `.github/workflows/ios.yml` with `shots=self`; .claude/rules/mobile-smooth.md,
/// "Measuring it"). Debug builds only, and only with the launch argument `-typingProbe <case>`: a few seconds after
/// the reply box gets the focus, the app types into it itself through UIKit's keyboard path (`UIKeyInput.insertText`),
/// 20 keys a second for 10 s, and notes every frame meanwhile. No XCUITest query falls into the window (a query walks
/// the whole accessibility tree on the main thread). The result is one line in the unified log (subsystem
/// `typingprobe`), read by scripts/ios-typing-summary.mjs:
/// `RESULT <case> keys=<typed>/200 field=<chars that reached the box> frames=<n> slow=<frames over 25 ms> worst=<ms> p90=<ms> hitch=<ms>`.
/// Release builds keep only empty calls.
enum TypingProbe {
    #if DEBUG
    static let log = Logger(subsystem: "typingprobe", category: "typing")
    /// The case name (`-typingProbe`); nil: the probe is off.
    static let name = UserDefaults.standard.string(forKey: "typingProbe").flatMap { $0.isEmpty ? nil : $0 }

    /// The reply box got the focus (TaskChat): starts the window once per launch.
    @MainActor static func focused() {
        guard let name else { return }
        SelfTyper.shared.start(name)
    }

    /// A line for the log while the probe is on (the chat's trim, TaskChat.trimEarlier).
    static func note(_ s: @autoclosure () -> String) {
        guard name != nil else { return }
        let text = s()
        log.log("NOTE \(text, privacy: .public)")
    }

    /// `-demoBusy <s>` (Demo.swift): the long chat's agent writes the whole time through the real streaming path
    /// (`AgentText.apply`), ~30 chunks a second, so throttling while composing is exercised too.
    @MainActor static func busyText(_ taskId: String) {
        Task { @MainActor in
            var at = 0
            for i in 0 ..< 1800 {
                try? await Task.sleep(for: .milliseconds(33))
                let piece = "word\(i) " + (i % 40 == 39 ? "\n\n" : "")
                AgentText.apply(taskId, at: at, piece: piece)
                at += piece.count
            }
        }
    }

    /// `-demoStreamGrow <s>` (ChatListTests): after `delay` seconds, streams one line every 200 ms for 10 s via
    /// `AgentText.apply` so UI tests can verify bottom-follow and scroll-hold while streaming.
    @MainActor static func streamGrow(_ taskId: String, after delay: Double) {
        Task { @MainActor in
            if delay > 0 {
                try? await Task.sleep(for: .milliseconds(Int(delay * 1000)))
            }
            var at = 0
            for i in 1 ... 50 {
                let piece = "Stream line \(i) from the live agent response.\n"
                AgentText.apply(taskId, at: at, piece: piece)
                at += piece.count
                try? await Task.sleep(for: .milliseconds(200))
            }
        }
    }
    #else
    @inline(__always) static func focused() {}
    @inline(__always) static func note(_ s: @autoclosure () -> String) {}
    @inline(__always) static func busyText(_ taskId: String) {}
    @inline(__always) static func streamGrow(_ taskId: String, after delay: Double) {}
    #endif
}

#if DEBUG
/// Types into the focused reply box and measures the frames meanwhile (TypingProbe).
@MainActor private final class SelfTyper: NSObject {
    static let shared = SelfTyper()
    static let keysPerSecond = 20.0
    static let seconds = 10.0
    private let line = Array("This is a short test whether typing stays smooth here. ") // i18n-ignore: debug-only typing probe
    private var started = false
    private var typed = 0
    private var startLength = 0
    private var t0: CFTimeInterval = 0
    private var link: CADisplayLink?
    private var lastFrame: CFTimeInterval = 0
    private var frames: [Double] = []

    func start(_ name: String) {
        guard !started else { return }
        started = true
        // `-typingProbeDelay <s>`: a longer wait before the window (at least 5 s: the chat and XCUITest's tap settle
        // after the focus before typing starts).
        let wait = max(5, UserDefaults.standard.double(forKey: "typingProbeDelay"))
        // The box starts empty: a draft saved by an earlier run would make the text longer than in the other runs.
        DispatchQueue.main.asyncAfter(deadline: .now() + wait - 1) { self.clearBox() }
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { self.run(name) }
    }

    private func box() -> UITextInput? { FirstResponder.find() as? UITextInput }

    private func length(_ b: UITextInput?) -> Int {
        guard let b, let all = b.textRange(from: b.beginningOfDocument, to: b.endOfDocument) else { return 0 }
        return b.text(in: all)?.count ?? 0
    }

    private func clearBox() {
        guard let b = box(), length(b) > 0 else { return }
        b.selectedTextRange = b.textRange(from: b.beginningOfDocument, to: b.endOfDocument)
        b.deleteBackward()
    }

    private func run(_ name: String) {
        let log = TypingProbe.log
        startLength = length(box())
        log.log("MARK START \(name, privacy: .public)")
        t0 = CACurrentMediaTime()
        let l = CADisplayLink(target: self, selector: #selector(tick(_:)))
        l.add(to: .main, forMode: .common)
        link = l
        // A missed fire (the main thread was busy) is not made up: fewer keys in the window is part of the result.
        let timer = Timer(timeInterval: 1 / Self.keysPerSecond, repeats: true) { t in
            MainActor.assumeIsolated {
                if CACurrentMediaTime() - self.t0 >= Self.seconds {
                    t.invalidate()
                    self.finish(name)
                    return
                }
                guard let b = self.box() else { return }
                b.insertText(String(self.line[self.typed % self.line.count]))
                self.typed += 1
            }
        }
        RunLoop.main.add(timer, forMode: .common)
    }

    @objc private func tick(_ l: CADisplayLink) {
        let t = l.timestamp
        if lastFrame > 0 { frames.append((t - lastFrame) * 1000) }
        lastFrame = t
    }

    private func finish(_ name: String) {
        link?.invalidate()
        link = nil
        let field = length(box()) - startLength
        let sorted = frames.sorted()
        let p90 = sorted.isEmpty ? 0 : sorted[min(sorted.count - 1, Int(0.9 * Double(sorted.count)))]
        let slow = frames.filter { $0 > 25 }.count
        let hitch = frames.reduce(0) { $0 + max(0, $1 - 1000.0 / 60) }
        let due = Int(Self.keysPerSecond * Self.seconds)
        let log = TypingProbe.log
        log.log("MARK END \(name, privacy: .public)")
        log.log("RESULT \(name, privacy: .public) keys=\(self.typed, privacy: .public)/\(due, privacy: .public) field=\(field, privacy: .public) frames=\(sorted.count, privacy: .public) slow=\(slow, privacy: .public) worst=\(Int(sorted.last ?? 0), privacy: .public) p90=\(Int(p90), privacy: .public) hitch=\(Int(hitch), privacy: .public)")
    }
}

/// The first responder (the focused text field).
@MainActor private enum FirstResponder {
    static weak var found: UIResponder?
    static func find() -> UIResponder? {
        found = nil
        UIApplication.shared.sendAction(#selector(UIResponder.typingProbeGrab), to: nil, from: nil, for: nil)
        return found
    }
}

extension UIResponder {
    @objc fileprivate func typingProbeGrab() { FirstResponder.found = self }
}
#endif
