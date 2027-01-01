import XCTest
@testable import Dreamshift

/// Settings › Maintenance's words: every case of web/care.cases.json, the same cases web/care.test.ts and the Android app's
/// CareTest run.
final class CareTests: XCTestCase {
    struct FailureIn: Decodable { var fixedAt: Double?; var repair: CareFailure.Repair?; var report: CareFailure.Report? }
    struct Behind: Decodable { var commits: Int; var stale: Bool? }
    struct UpdateIn: Decodable {
        struct Version: Decodable { var behind: Behind? }
        var mode: String; var installed: Bool?; var auto: Bool?; var state: String?; var channel: String?; var message: String?; var version: Version?
    }
    struct Cases: Decodable {
        struct State: Decodable { var name: String; var `in`: FailureIn; var out: CareRules.Label }
        struct Kind: Decodable { var `in`: String; var out: String }
        struct Update: Decodable { var name: String; var `in`: UpdateIn; var out: CareRules.Line }
        struct Nightly: Decodable { var name: String; var `in`: CareStatus.Nightly; var now: Double; var out: String }
        struct Report: Decodable { var id: String; var label: String }
        var state: [State]
        var kind: [Kind]
        var update: [Update]
        var nightly: [Nightly]
        var reports: [Report]
        struct Devices: Decodable { var name: String; var `in`: [SeenDevice]; var out: [DeviceRow] }
        struct Progress: Decodable { var name: String; var `in`: UpdateFeed; var out: UpdateProgressView }
        struct Facts: Decodable { var state: String?; var message: String?; var pending: Bool?; var running: String?; var checkedAt: Double?; var updatedAt: Double?; var working: Int? }
        struct FeedIn: Decodable { var s: Facts?; var askedAt: Double; var unreachable: Bool?; var before: UpdateBefore? }
        struct FeedOut: Decodable, Equatable { var phase: String; var message: String? }
        struct Feed: Decodable { var name: String; var `in`: FeedIn; var out: FeedOut }
        var devices: [Devices]
        var progress: [Progress]
        var feed: [Feed]
    }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: CareTests.self).url(forResource: "care.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testStateCases() throws {
        for c in try cases().state {
            let f = CareFailure(id: "f_1", at: 1, last: 1, count: 1, kind: "run-failed", task: "t", title: "Mail", text: "Failed: x", repair: c.in.repair, fixedAt: c.in.fixedAt, report: c.in.report)
            XCTAssertEqual(CareRules.failureState(f), c.out, c.name)
        }
    }

    func testKindCases() throws {
        for c in try cases().kind { XCTAssertEqual(CareRules.kindLabel(c.in), c.out, c.in) }
    }

    func testUpdateCases() throws {
        for c in try cases().update {
            let i = c.in
            let v = i.version.map { VersionInfo(behind: $0.behind.map { VersionInfo.Behind(commits: $0.commits, stale: $0.stale) }) }
            let u = CareStatus.Update(mode: i.mode, installed: i.installed, auto: i.auto, state: i.state, channel: i.channel, message: i.message, version: v)
            XCTAssertEqual(CareRules.updateLine(u), c.out, c.name)
        }
    }

    func testNightlyCases() throws {
        for c in try cases().nightly { XCTAssertEqual(CareRules.nightlyLine(c.in, now: c.now), c.out, c.name) }
    }

    /// Update settings › Versions (web/devices.ts deviceRows).
    func testDeviceCases() throws {
        for c in try cases().devices { XCTAssertEqual(CareRules.deviceRows(c.in), c.out, c.name) }
    }

    /// The update's steps (web/updateprogress.ts updateView).
    func testProgressCases() throws {
        for c in try cases().progress {
            var v = CareRules.updateView(c.in)
            XCTAssertEqual(v.percent, c.out.percent, accuracy: 0.06, c.name)
            v.percent = c.out.percent
            XCTAssertEqual(v, c.out, c.name)
        }
    }

    /// A server's update state as a feed (web/updateprogress.ts serverFeed).
    func testFeedCases() throws {
        for c in try cases().feed {
            let s = c.in.s.map { f in ServerUpdate(installed: true, running: f.running, state: f.state, message: f.message, checkedAt: f.checkedAt, updatedAt: f.updatedAt, working: f.working, pending: f.pending) }
            let f = CareRules.serverFeed(s, askedAt: c.in.askedAt, unreachable: c.in.unreachable ?? false, before: c.in.before)
            XCTAssertEqual(Cases.FeedOut(phase: f.phase, message: f.message), c.out, c.name)
        }
    }

    func testReportChoices() throws {
        XCTAssertEqual(CareRules.reports.map { "\($0.id)=\($0.label)" }, try cases().reports.map { "\($0.id)=\($0.label)" })
    }

    /// Update now's answer from an older server has no state of its own (no running commit, no times): no `before`, so
    /// the feed judges a result by the time the person asked, as before.
    func testServerBeforeOfAnOlderServer() {
        XCTAssertNil(CareRules.serverBefore(nil))
        XCTAssertNil(CareRules.serverBefore(ServerUpdate(installed: true, state: "current")))
        XCTAssertEqual(CareRules.serverBefore(ServerUpdate(installed: true, running: "abc123", checkedAt: 5)),
                       UpdateBefore(running: "abc123", checkedAt: 5, updatedAt: nil))
    }
}
