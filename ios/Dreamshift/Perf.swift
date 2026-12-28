import Foundation
import MetricKit
import os
import UIKit

/// Stutter and hang measurement (.claude/rules/mobile-smooth.md, "Measuring it").
///
/// 1. Signposts: intervals around the work that can cost a frame (the list's decode and publish, the Store's derived
///    lists, a Markdown parse, an image decode). Instruments (os_signpost, subsystem = the bundle id, category "perf")
///    and XCTest's metrics read them. Nothing is logged; while nobody traces, `isEnabled` is false and each call is one
///    check.
/// 2. MetricKit (`PerfMetrics`): the phone's own daily numbers (scroll hitches, hang times, launch) and hang
///    diagnostics with their call stacks, kept small on disk (`PerfStore`) and sent only inside a bug report the person
///    sends ("Errors and logs"). MetricKit delivers at most once a day, on a real device (TestFlight builds), never in
///    the simulator.
enum Perf {
    static let signposter = OSSignposter(subsystem: Bundle.main.bundleIdentifier ?? "dev.taskdesk.mobile", category: "perf")

    /// `body` as one interval named `name`.
    @inline(__always)
    static func interval<T>(_ name: StaticString, _ body: () throws -> T) rethrows -> T {
        guard signposter.isEnabled else { return try body() }
        return try signposter.withIntervalSignpost(name, id: signposter.makeSignpostID(), around: body)
    }

    /// The start of an interval that spans an `await` (end it with `end`); nil while nobody traces.
    @inline(__always)
    static func begin(_ name: StaticString) -> OSSignpostIntervalState? {
        guard signposter.isEnabled else { return nil }
        return signposter.beginInterval(name, id: signposter.makeSignpostID())
    }

    @inline(__always)
    static func end(_ name: StaticString, _ state: OSSignpostIntervalState?) {
        if let state { signposter.endInterval(name, state) }
    }
}

// MARK: - What is kept

/// The numbers of the last MetricKit day (a payload covers about 24 hours).
struct PerfDay: Codable, Equatable {
    var from: Date
    var to: Date
    var build: String?
    /// Time spent in scroll hitches, ms per s of scrolling (`MXAnimationMetric.scrollHitchTimeRatio`).
    var hitchMsPerS: Double?
    /// The hang time histogram (`MXAppResponsivenessMetric.histogrammedApplicationHangTime`).
    var hangs: [Bucket] = []
    /// Mean time to the first frame after a launch, and to resume from the background (from their histograms).
    var launchMs: Double?
    var resumeMs: Double?

    struct Bucket: Codable, Equatable {
        var fromMs: Double
        var toMs: Double
        var count: Int
    }

    /// The mean of a histogram, each bucket counted at its middle; nil when it is empty.
    static func mean(_ buckets: [Bucket]) -> Double? {
        let n = buckets.reduce(0) { $0 + $1.count }
        guard n > 0 else { return nil }
        return buckets.reduce(0.0) { $0 + ($1.fromMs + $1.toMs) / 2 * Double($1.count) } / Double(n)
    }
}

/// One hang MetricKit reported: when, how long, the main thread's stack (trimmed, one "Binary +0xoffset" per frame).
struct PerfHang: Codable, Equatable {
    var at: Date
    var ms: Double
    var stack: [String]
}

/// What the app keeps: the last day, the last few hangs and the last two days of typing. A few KB at most.
struct PerfRecord: Codable, Equatable {
    static let maxHangs = 3
    static let maxFrames = 30
    static let maxLine = 1900
    /// Today and the day before (a bug report carries at most 8 lines: the day, the typing and opening days, the hangs).
    static let maxTypingDays = 2

    var day: PerfDay?
    var hangs: [PerfHang] = []
    /// The typing meter's days (`TypingMeter`), oldest first. Optional: a record of an older build has none.
    var typing: [PerfTyping]? = nil
    /// How fast the app opened, per day (`PerfOpen`), oldest first. Optional: a record of an older build has none.
    var opens: [PerfOpen]? = nil

    /// One opening of the app: `listMs`, from coming to the front to the first current list; `netMs`, one start of the
    /// Dreamshift network. A new day drops the oldest beyond `maxTypingDays`.
    mutating func take(listMs: Double? = nil, netMs: Double? = nil, day: String) {
        var list = opens ?? []
        var i = list.firstIndex { $0.day == day }
        if i == nil { list.append(PerfOpen(day: day)); i = list.count - 1 }
        if let ms = listMs { list[i!].list = PerfOpen.adding(ms, to: list[i!].list) }
        if let ms = netMs { list[i!].net = PerfOpen.adding(ms, to: list[i!].net) }
        list.sort { $0.day < $1.day }
        if list.count > Self.maxTypingDays { list.removeFirst(list.count - Self.maxTypingDays) }
        opens = list
    }

    /// One stretch of typing (a focus of the reply box) goes into its day; a new day drops the oldest beyond `maxTypingDays`.
    mutating func take(_ t: PerfTyping, day: String) {
        var t = t
        t.day = day
        var list = typing ?? []
        if let i = list.firstIndex(where: { $0.day == day }) { list[i].merge(t) } else { list.append(t) }
        list.sort { $0.day < $1.day }
        if list.count > Self.maxTypingDays { list.removeFirst(list.count - Self.maxTypingDays) }
        typing = list
    }

    /// A newer day replaces the kept one; an older one (MetricKit's past payloads at start) does not.
    mutating func take(_ d: PerfDay) {
        if let old = day, old.to > d.to { return }
        day = d
    }

    mutating func take(_ h: PerfHang) {
        guard !hangs.contains(h) else { return }
        hangs.append(h)
        hangs.sort { $0.at < $1.at }
        if hangs.count > Self.maxHangs { hangs.removeFirst(hangs.count - Self.maxHangs) }
    }

    /// The lines a bug report carries (`clientPerf`) and the report sheet shows; empty when nothing came yet.
    var lines: [String] {
        let f = ISO8601DateFormatter()
        var out: [String] = []
        if let d = day {
            var parts: [String] = []
            if let h = d.hitchMsPerS { parts.append("scroll hitches \(Self.num(h)) ms/s") }
            if let l = d.launchMs { parts.append("launch \(Self.num(l)) ms") }
            if let r = d.resumeMs { parts.append("resume \(Self.num(r)) ms") }
            let hung = d.hangs.filter { $0.count > 0 }
            parts.append(hung.isEmpty ? "no hangs" : "hangs " + hung.map { "\(Self.num($0.fromMs))–\(Self.num($0.toMs)) ms ×\($0.count)" }.joined(separator: ", "))
            let build = d.build.map { " build \($0)" } ?? ""
            out.append("day \(f.string(from: d.from)) – \(f.string(from: d.to))\(build): " + parts.joined(separator: ", "))
        }
        for t in typing ?? [] { out.append(Self.line(t)) }
        for o in opens ?? [] { out.append(o.line) }
        for h in hangs {
            let line = "hang \(f.string(from: h.at)) \(Self.num(h.ms)) ms: " + h.stack.joined(separator: " < ")
            out.append(line.count > Self.maxLine ? String(line.prefix(Self.maxLine)) + "…" : line)
        }
        return out
    }

    /// "typing 2026-12-18: p50 12 ms, p90 40 ms, p99 120 ms, max 300 ms, 812 keys, stalls 3 (longest 180 ms), rows ≤ 75, focused 340 s"
    static func line(_ t: PerfTyping) -> String {
        var parts: [String] = []
        if let p50 = t.percentile(0.5), let p90 = t.percentile(0.9), let p99 = t.percentile(0.99) {
            parts.append("p50 \(num(p50)) ms, p90 \(num(p90)) ms, p99 \(num(p99)) ms, max \(num(t.maxMs)) ms")
        }
        parts.append("\(t.keys) keys")
        parts.append(t.stalls == 0 ? "no stalls" : "stalls \(t.stalls) (longest \(num(t.longestStallMs)) ms)")
        parts.append("rows ≤ \(t.maxRows)")
        parts.append("focused \(num(t.focusedS)) s")
        return "typing \(t.day): " + parts.joined(separator: ", ")
    }

    private static func num(_ v: Double) -> String {
        v >= 100 || v == v.rounded() ? String(Int(v.rounded())) : String(format: "%.1f", v)
    }

    /// The frames of the hang's main thread from `MXCallStackTree.jsonRepresentation()`: the thread the hang is
    /// attributed to (else the first), down the frame with the most samples at each level, at most `max` frames.
    static func frames(_ json: Data, max: Int = maxFrames) -> [String] {
        guard let obj = try? JSONSerialization.jsonObject(with: json) as? [String: Any],
              let stacks = obj["callStacks"] as? [[String: Any]], !stacks.isEmpty else { return [] }
        let thread = stacks.first { $0["threadAttributed"] as? Bool == true } ?? stacks[0]
        var level = thread["callStackRootFrames"] as? [[String: Any]] ?? []
        var out: [String] = []
        while out.count < max, let frame = level.max(by: { ($0["sampleCount"] as? Int ?? 0) < ($1["sampleCount"] as? Int ?? 0) }) {
            let name = frame["binaryName"] as? String ?? "?"
            let offset = (frame["offsetIntoBinaryTextSegment"] as? NSNumber)?.uint64Value ?? 0
            out.append("\(name) +0x\(String(offset, radix: 16))")
            level = frame["subFrames"] as? [[String: Any]] ?? []
        }
        return out
    }
}

/// One day of opening the app (Store.start, MeshNet.startNode): how long each opening took to show a current list
/// (from coming to the front to the first list load or push-stream change that came through: a 200, a 304 or a change),
/// and how long each start of the Dreamshift network took. Whole ms, at most `maxSamples` each (the newest), so a day
/// stays a few KB.
struct PerfOpen: Codable, Equatable {
    /// The local day, "2026-12-28".
    var day: String
    var list: [Int] = []
    var net: [Int] = []

    static let maxSamples = 200

    /// Keeps one opening's numbers in `perf.json`, off the calling thread.
    static func record(listMs: Double? = nil, netMs: Double? = nil) {
        let day = PerfTyping.dayKey(Date())
        DispatchQueue.global(qos: .utility).async { PerfStore.update { $0.take(listMs: listMs, netMs: netMs, day: day) } }
    }

    static func adding(_ ms: Double, to s: [Int]) -> [Int] {
        var s = s
        s.append(max(0, Int(ms.rounded())))
        if s.count > maxSamples { s.removeFirst(s.count - maxSamples) }
        return s
    }

    /// The value `p` (0…1) of the samples stay within (the sample at rank ⌈p·n⌉); nil: none.
    static func percentile(_ s: [Int], _ p: Double) -> Int? {
        guard !s.isEmpty else { return nil }
        let sorted = s.sorted()
        let rank = min(sorted.count, max(1, Int((p * Double(sorted.count) - 1e-9).rounded(.up))))
        return sorted[rank - 1]
    }

    /// "open 2026-12-28: current list p50 420 ms, p90 1800 ms, max 4100 ms (23 opens); network start p50 300 ms, p90 900 ms, max 4000 ms (12 starts)"
    var line: String {
        func part(_ name: String, _ s: [Int], _ unit: String) -> String {
            guard let p50 = Self.percentile(s, 0.5), let p90 = Self.percentile(s, 0.9), let mx = s.max() else { return "\(name): none" }
            return "\(name) p50 \(p50) ms, p90 \(p90) ms, max \(mx) ms (\(s.count) \(unit))"
        }
        return "open \(day): " + part("current list", list, "opens") + "; " + part("network start", net, "starts")
    }
}

/// One day of typing in the reply box (`TypingMeter`): how long a key waited for the next frame, the main thread's
/// stalls while the box had the focus, and the most chat rows shown meanwhile. The latencies are a histogram (`counts`
/// over `edges`), so a day stays a few hundred bytes however much is typed; its percentiles are a bucket's upper end.
/// One sample per frame that had keys waiting: the wait of the first of them.
struct PerfTyping: Codable, Equatable {
    /// The local day, "2026-12-18".
    var day: String
    var keys = 0
    var counts: [Int] = Array(repeating: 0, count: PerfTyping.edges.count + 1)
    var maxMs: Double = 0
    var stalls = 0
    var longestStallMs: Double = 0
    var focusedS: Double = 0
    var maxRows = 0

    /// A frame gap this long is a stall (the main thread was busy).
    static let stallMs: Double = 50
    /// The buckets' upper ends in ms: every 2 ms to 100, every 10 ms to 500, every 100 ms to 2000; the last bucket
    /// (`counts`' last) is everything above.
    static let edges: [Double] = Array(stride(from: 2.0, through: 100, by: 2)) + Array(stride(from: 110.0, through: 500, by: 10))
        + Array(stride(from: 600.0, through: 2000, by: 100))

    init(day: String) { self.day = day }

    static func bucket(_ ms: Double) -> Int { edges.firstIndex { ms <= $0 } ?? edges.count }

    mutating func add(latencyMs ms: Double) {
        if counts.count != Self.edges.count + 1 { counts = Array(repeating: 0, count: Self.edges.count + 1) }
        counts[Self.bucket(ms)] += 1
        maxMs = max(maxMs, ms)
    }

    mutating func add(stallMs ms: Double) {
        stalls += 1
        longestStallMs = max(longestStallMs, ms)
    }

    var samples: Int { counts.reduce(0, +) }

    /// The latency `p` (0…1) of the samples stay within: the upper end of the bucket that reaches it, at most the
    /// longest seen. nil: no samples.
    func percentile(_ p: Double) -> Double? {
        let n = samples
        guard n > 0 else { return nil }
        // The sample at rank ⌈p·n⌉ (a hair less first: 0.9 × 100 must not round up to 91).
        let rank = min(n, max(1, Int((p * Double(n) - 1e-9).rounded(.up))))
        var seen = 0
        for (i, c) in counts.enumerated() {
            seen += c
            if seen >= rank { return i < Self.edges.count ? min(Self.edges[i], maxMs) : maxMs }
        }
        return maxMs
    }

    /// Another stretch of the same day added to this one.
    mutating func merge(_ o: PerfTyping) {
        keys += o.keys
        if counts.count != o.counts.count { counts = Array(repeating: 0, count: Self.edges.count + 1) }
        if o.counts.count == counts.count { for i in counts.indices { counts[i] += o.counts[i] } }
        maxMs = max(maxMs, o.maxMs)
        stalls += o.stalls
        longestStallMs = max(longestStallMs, o.longestStallMs)
        focusedS += o.focusedS
        maxRows = max(maxRows, o.maxRows)
    }

    /// The local day of `date` ("2026-12-18").
    static func dayKey(_ date: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }
}

/// Measures typing in the reply box on a real phone, for the bug report's Performance lines: while the box has the
/// focus (TaskDetailView `focused`), a display link notes how long each key (DraftBox.typed) waited for the next frame,
/// and every frame gap over `PerfTyping.stallMs` (the main thread was busy). Only while focused and in front; per frame
/// a few numbers, nothing allocated. What a focus collected goes into `perf.json` when the focus goes (or the app leaves
/// the front), off the main thread.
@MainActor
final class TypingMeter: NSObject {
    static let shared = TypingMeter()

    /// The rows the open chat shows now (TaskChat).
    var rows = 0
    private var focused = false
    private var link: CADisplayLink?
    /// When the display link started (focused time), its last frame, and the first key not drawn yet (0: none).
    private var since: CFTimeInterval = 0
    private var lastFrame: CFTimeInterval = 0
    private var keyAt: CFTimeInterval = 0
    private var got = PerfTyping(day: "")
    private var observing = false

    /// The reply box got or lost the focus.
    func focus(_ on: Bool) {
        guard on != focused else { return }
        focused = on
        observe()
        if on { start() } else { stop() }
    }

    /// A key came into the reply box.
    func key() {
        guard link != nil else { return }
        got.keys += 1
        if rows > got.maxRows { got.maxRows = rows }
        if keyAt == 0 { keyAt = CACurrentMediaTime() }
    }

    private func start() {
        guard link == nil else { return }
        let l = CADisplayLink(target: self, selector: #selector(tick(_:)))
        // 60 frames a second are enough to see a stall; the phone still draws faster for anything else that asks.
        l.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        l.add(to: .main, forMode: .common)
        link = l
        since = CACurrentMediaTime()
        lastFrame = 0
        keyAt = 0
    }

    private func stop() {
        guard let l = link else { return }
        l.invalidate()
        link = nil
        got.focusedS += CACurrentMediaTime() - since
        keyAt = 0
        let done = got
        got = PerfTyping(day: "")
        guard done.keys > 0 || done.stalls > 0 else { return }
        let day = PerfTyping.dayKey(Date())
        DispatchQueue.global(qos: .utility).async { PerfStore.update { $0.take(done, day: day) } }
    }

    @objc private func tick(_ l: CADisplayLink) {
        let t = CACurrentMediaTime()
        if lastFrame > 0 {
            let gapMs = (t - lastFrame) * 1000
            if gapMs > PerfTyping.stallMs { got.add(stallMs: gapMs) }
        }
        lastFrame = t
        if keyAt > 0 {
            got.add(latencyMs: (t - keyAt) * 1000)
            keyAt = 0
        }
    }

    /// In the background the link stops (and what it collected is kept); back in front it starts again while focused.
    private func observe() {
        guard !observing else { return }
        observing = true
        let nc = NotificationCenter.default
        _ = nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { TypingMeter.shared.stop() }
        }
        _ = nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated {
                let m = TypingMeter.shared
                if m.focused { m.start() }
            }
        }
    }
}

/// The record on disk (Application Support/perf.json). MetricKit calls in on its own queue; the bug report reads it.
enum PerfStore {
    private static let lock = NSLock()
    private static var file: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("perf.json")
    }

    static func read() -> PerfRecord {
        lock.lock()
        defer { lock.unlock() }
        return load()
    }

    static func update(_ change: (inout PerfRecord) -> Void) {
        lock.lock()
        defer { lock.unlock() }
        var r = load()
        let before = r
        change(&r)
        guard r != before, let data = try? JSONEncoder().encode(r) else { return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: file, options: .atomic)
    }

    static var lines: [String] { read().lines }

    private static func load() -> PerfRecord {
        guard let data = try? Data(contentsOf: file) else { return PerfRecord() }
        return (try? JSONDecoder().decode(PerfRecord.self, from: data)) ?? PerfRecord()
    }
}

// MARK: - MetricKit

/// Registered once at launch (`DreamshiftApp.init`). Sends nothing of its own: it only keeps the numbers for a report.
final class PerfMetrics: NSObject, MXMetricManagerSubscriber {
    static let shared = PerfMetrics()

    @MainActor static func start() {
        let m = MXMetricManager.shared
        m.add(shared)
        // What came while the app was not running (the last few days): taken as if it came now.
        let past = m.pastPayloads, pastDiagnostics = m.pastDiagnosticPayloads
        DispatchQueue.global(qos: .utility).async {
            if !past.isEmpty { shared.didReceive(past) }
            if !pastDiagnostics.isEmpty { shared.didReceive(pastDiagnostics) }
        }
    }

    func didReceive(_ payloads: [MXMetricPayload]) {
        let days = payloads.map(Self.day)
        guard !days.isEmpty else { return }
        PerfStore.update { r in for d in days { r.take(d) } }
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        var hangs: [PerfHang] = []
        for p in payloads {
            for h in p.hangDiagnostics ?? [] {
                hangs.append(PerfHang(at: p.timeStampEnd, ms: h.hangDuration.converted(to: .milliseconds).value,
                                      stack: PerfRecord.frames(h.callStackTree.jsonRepresentation())))
            }
        }
        guard !hangs.isEmpty else { return }
        PerfStore.update { r in for h in hangs { r.take(h) } }
    }

    private static func day(_ p: MXMetricPayload) -> PerfDay {
        var d = PerfDay(from: p.timeStampBegin, to: p.timeStampEnd, build: p.metaData?.applicationBuildVersion)
        if let r = p.animationMetrics?.scrollHitchTimeRatio { d.hitchMsPerS = r.value }
        if let h = p.applicationResponsivenessMetrics?.histogrammedApplicationHangTime { d.hangs = buckets(h) }
        if let l = p.applicationLaunchMetrics {
            d.launchMs = PerfDay.mean(buckets(l.histogrammedTimeToFirstDraw))
            d.resumeMs = PerfDay.mean(buckets(l.histogrammedApplicationResumeTime))
        }
        return d
    }

    private static func buckets(_ h: MXHistogram<UnitDuration>) -> [PerfDay.Bucket] {
        h.bucketEnumerator.allObjects.compactMap { o -> PerfDay.Bucket? in
            guard let b = o as? MXHistogramBucket<UnitDuration> else { return nil }
            return PerfDay.Bucket(fromMs: b.bucketStart.converted(to: .milliseconds).value,
                                  toMs: b.bucketEnd.converted(to: .milliseconds).value, count: b.bucketCount)
        }
    }
}
