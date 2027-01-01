import XCTest
@testable import Dreamshift

/// DateText: every case of web/datetext.cases.json, the same cases web/dayyear.test.ts and Android's DateTextTest run.
/// Times there are wall-clock times; read here in UTC.
final class DateTextTests: XCTestCase {
    struct Cases: Decodable { var cases: [Case] }
    struct Case: Decodable {
        var name: String, lang: String, want: String
        var day: String?, year: Bool?, weekday: String?, stamp: String?, now: String?
    }

    private let utc = TimeZone(identifier: "UTC")!

    private func at(_ s: String) -> Date {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = utc
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return f.date(from: s)!
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: DateTextTests.self).url(forResource: "datetext.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(cases.count, 30)
        for c in cases {
            let locale = (Lang(rawValue: c.lang) ?? .en).locale
            let got: String
            if let d = c.day {
                got = DateText.day(at(d), year: c.year ?? false, locale: locale, zone: utc)
            } else if let d = c.weekday {
                got = DateText.weekday(at(d), locale: locale, zone: utc)
            } else {
                got = DateText.stamp(at(c.stamp ?? ""), now: at(c.now ?? ""), locale: locale, zone: utc)
            }
            XCTAssertEqual(got, c.want, c.name)
        }
    }

    func testTimeAndZone() {
        XCTAssertEqual(DateText.time(at("2026-12-24T09:05"), zone: utc), "09:05")
        // 23:30 UTC on the 18th is the 19th, 08:30 in Tokyo: another day there (a Bot's first check in its own zone).
        let tokyo = TimeZone(identifier: "Asia/Tokyo")!
        XCTAssertEqual(DateText.stamp(at("2026-12-18T23:30"), now: at("2026-12-18T12:00"), locale: Lang.en.locale, zone: tokyo), "Sat 08:30")
    }
}
