import XCTest
@testable import Dreamshift

/// The performance record a bug report carries (Perf.swift): MetricKit's day, the last hangs and their stacks.
final class PerfTests: XCTestCase {
    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    func testNewerDayWinsOlderDoesNot() {
        var r = PerfRecord()
        r.take(PerfDay(from: t0, to: t0.addingTimeInterval(86_400), hitchMsPerS: 4))
        r.take(PerfDay(from: t0.addingTimeInterval(-86_400), to: t0, hitchMsPerS: 9))
        XCTAssertEqual(r.day?.hitchMsPerS, 4)
        r.take(PerfDay(from: t0.addingTimeInterval(86_400), to: t0.addingTimeInterval(2 * 86_400), hitchMsPerS: 2.5))
        XCTAssertEqual(r.day?.hitchMsPerS, 2.5)
    }

    func testKeepsTheLastThreeHangsOnce() {
        var r = PerfRecord()
        for i in 0 ..< 5 { r.take(PerfHang(at: t0.addingTimeInterval(Double(i)), ms: 300, stack: ["Dreamshift +0x\(i)"])) }
        r.take(PerfHang(at: t0.addingTimeInterval(4), ms: 300, stack: ["Dreamshift +0x4"]))
        XCTAssertEqual(r.hangs.count, PerfRecord.maxHangs)
        XCTAssertEqual(r.hangs.map(\.stack), [["Dreamshift +0x2"], ["Dreamshift +0x3"], ["Dreamshift +0x4"]])
    }

    func testLines() {
        var r = PerfRecord()
        XCTAssertEqual(r.lines, [])
        var d = PerfDay(from: t0, to: t0.addingTimeInterval(86_400), build: "42", hitchMsPerS: 4.2)
        d.hangs = [.init(fromMs: 0, toMs: 250, count: 0), .init(fromMs: 250, toMs: 500, count: 3)]
        d.launchMs = PerfDay.mean([.init(fromMs: 0, toMs: 1000, count: 1), .init(fromMs: 1000, toMs: 2000, count: 1)])
        r.take(d)
        r.take(PerfHang(at: t0, ms: 1250, stack: ["Dreamshift +0x1a", "SwiftUI +0x2b"]))
        XCTAssertEqual(r.lines.count, 2)
        XCTAssertTrue(r.lines[0].contains("build 42: scroll hitches 4.2 ms/s, launch 1000 ms, hangs 250–500 ms ×3"), r.lines[0])
        XCTAssertTrue(r.lines[1].hasSuffix(" 1250 ms: Dreamshift +0x1a < SwiftUI +0x2b"), r.lines[1])
        XCTAssertNil(PerfDay.mean([]))
    }

    // MARK: Opening the app (PerfOpen)

    func testOpensKeepTwoDaysAndTheirLine() {
        var r = PerfRecord()
        for ms in [120.4, 300, 450, 900, 4100] { r.take(listMs: ms, day: "2026-12-27") }
        r.take(netMs: 9.6, day: "2026-12-27")
        XCTAssertEqual(r.opens?.first?.list, [120, 300, 450, 900, 4100])
        XCTAssertEqual(r.opens?.first?.net, [10])
        XCTAssertEqual(r.opens?.first?.line, "open 2026-12-27: current list p50 450 ms, p90 4100 ms, max 4100 ms (5 opens); network start p50 10 ms, p90 10 ms, max 10 ms (1 starts)")
        r.take(listMs: 200, day: "2026-12-28")
        r.take(listMs: 210, day: "2026-12-29")
        XCTAssertEqual(r.opens?.map(\.day), ["2026-12-28", "2026-12-29"])
        XCTAssertEqual(r.opens?.last?.line, "open 2026-12-29: current list p50 210 ms, p90 210 ms, max 210 ms (1 opens); network start: none")
        XCTAssertTrue(r.lines.contains("open 2026-12-29: current list p50 210 ms, p90 210 ms, max 210 ms (1 opens); network start: none"))
    }

    func testOpensKeepTheNewestSamples() {
        var r = PerfRecord()
        for i in 0 ..< PerfOpen.maxSamples + 5 { r.take(listMs: Double(i), day: "2026-12-28") }
        XCTAssertEqual(r.opens?.first?.list.count, PerfOpen.maxSamples)
        XCTAssertEqual(r.opens?.first?.list.first, 5)
        XCTAssertEqual(PerfOpen.percentile([], 0.5), nil)
        XCTAssertEqual(PerfOpen.percentile(Array(1 ... 100), 0.9), 90)
    }

    func testAnOlderRecordWithoutOpensStillDecodes() throws {
        let old = try JSONEncoder().encode(PerfRecord())
        var json = try XCTUnwrap(JSONSerialization.jsonObject(with: old) as? [String: Any])
        json.removeValue(forKey: "opens")
        let r = try JSONDecoder().decode(PerfRecord.self, from: JSONSerialization.data(withJSONObject: json))
        XCTAssertNil(r.opens)
    }

    // MARK: The typing meter (TypingMeter, PerfTyping)

    func testTypingPercentilesComeFromTheBuckets() {
        var t = PerfTyping(day: "2026-12-18")
        XCTAssertNil(t.percentile(0.5), "no keys yet")
        for _ in 0 ..< 90 { t.add(latencyMs: 9) }   // bucket up to 10 ms
        for _ in 0 ..< 9 { t.add(latencyMs: 35) }   // up to 36 ms
        t.add(latencyMs: 2500)                       // above the last edge
        XCTAssertEqual(t.samples, 100)
        XCTAssertEqual(t.percentile(0.5), 10)
        XCTAssertEqual(t.percentile(0.9), 10)
        XCTAssertEqual(t.percentile(0.95), 36)
        XCTAssertEqual(t.percentile(0.99), 36)
        XCTAssertEqual(t.percentile(1), 2500, "the last bucket is the longest seen")
        XCTAssertEqual(t.maxMs, 2500)
        var one = PerfTyping(day: "d")
        one.add(latencyMs: 0.4)
        XCTAssertEqual(one.percentile(0.5), 0.4, "never more than the longest seen")
    }

    func testTypingDaysMergeAndRollOver() {
        var r = PerfRecord()
        var a = PerfTyping(day: "")
        a.keys = 10
        a.add(latencyMs: 12)
        a.add(stallMs: 80)
        a.focusedS = 30
        a.maxRows = 25
        r.take(a, day: "2026-12-17")
        var b = PerfTyping(day: "")
        b.keys = 5
        b.add(latencyMs: 400)
        b.add(stallMs: 300)
        b.maxRows = 75
        r.take(b, day: "2026-12-17")
        XCTAssertEqual(r.typing?.count, 1)
        let day = try? XCTUnwrap(r.typing?.first)
        XCTAssertEqual(day?.keys, 15)
        XCTAssertEqual(day?.samples, 2)
        XCTAssertEqual(day?.stalls, 2)
        XCTAssertEqual(day?.longestStallMs, 300)
        XCTAssertEqual(day?.maxRows, 75)
        XCTAssertEqual(day?.focusedS, 30)
        r.take(b, day: "2026-12-18")
        r.take(b, day: "2026-12-19")
        XCTAssertEqual(r.typing?.map(\.day), ["2026-12-18", "2026-12-19"], "two days at most, the oldest goes")
        XCTAssertEqual(PerfTyping.dayKey(Date(timeIntervalSince1970: 0), calendar: Calendar(identifier: .gregorian).with(zone: "UTC")), "1970-01-01")
    }

    func testTypingLine() {
        var r = PerfRecord()
        var t = PerfTyping(day: "")
        t.keys = 812
        for _ in 0 ..< 50 { t.add(latencyMs: 11) }
        for _ in 0 ..< 40 { t.add(latencyMs: 39) }
        for _ in 0 ..< 9 { t.add(latencyMs: 118) }
        t.add(latencyMs: 300)
        t.add(stallMs: 180)
        t.add(stallMs: 60)
        t.add(stallMs: 51)
        t.maxRows = 75
        t.focusedS = 340
        r.take(t, day: "2026-12-18")
        XCTAssertEqual(r.lines, ["typing 2026-12-18: p50 12 ms, p90 40 ms, p99 120 ms, max 300 ms, 812 keys, stalls 3 (longest 180 ms), rows ≤ 75, focused 340 s"])
        XCTAssertEqual(PerfRecord.line(PerfTyping(day: "2026-12-19")), "typing 2026-12-19: 0 keys, no stalls, rows ≤ 0, focused 0 s")
    }

    func testARecordOfAnOlderBuildStillReads() throws {
        let old = #"{"hangs":[{"at":0,"ms":300,"stack":["Taskdesk +0x1"]}]}"#
        let r = try JSONDecoder().decode(PerfRecord.self, from: Data(old.utf8))
        XCTAssertNil(r.typing)
        XCTAssertEqual(r.hangs.count, 1)
        var next = r
        next.take(PerfTyping(day: ""), day: "2026-12-18")
        let back = try JSONDecoder().decode(PerfRecord.self, from: JSONEncoder().encode(next))
        XCTAssertEqual(back, next)
        XCTAssertLessThan(try JSONEncoder().encode(next).count, 1500, "a typing day stays small")
    }

    func testFramesFollowTheAttributedThreadAndTheMostSamples() throws {
        let json = """
        {"callStackPerThread": true, "callStacks": [
          {"threadAttributed": false, "callStackRootFrames": [{"binaryName": "Other", "offsetIntoBinaryTextSegment": 1, "sampleCount": 9}]},
          {"threadAttributed": true, "callStackRootFrames": [
            {"binaryName": "Dreamshift", "offsetIntoBinaryTextSegment": 255, "sampleCount": 10, "subFrames": [
              {"binaryName": "SwiftUI", "offsetIntoBinaryTextSegment": 16, "sampleCount": 2},
              {"binaryName": "UIKitCore", "offsetIntoBinaryTextSegment": 4096, "sampleCount": 8, "subFrames": [
                {"binaryName": "libdyld.dylib", "offsetIntoBinaryTextSegment": 10, "sampleCount": 8}]}]}]}]}
        """
        let frames = PerfRecord.frames(Data(json.utf8))
        XCTAssertEqual(frames, ["Dreamshift +0xff", "UIKitCore +0x1000", "libdyld.dylib +0xa"])
        XCTAssertEqual(PerfRecord.frames(Data(json.utf8), max: 1), ["Dreamshift +0xff"])
        XCTAssertEqual(PerfRecord.frames(Data("not json".utf8)), [])
    }
}

private extension Calendar {
    func with(zone id: String) -> Calendar {
        var c = self
        c.timeZone = TimeZone(identifier: id) ?? c.timeZone
        return c
    }
}
