import Foundation

/// Every day and date the app writes, in the app's language (L10n.shared.locale): the day and month ("24 Dec", German
/// "24. Dez.", French "24 déc.", Spanish "24 dic"), the short weekday, and the rule for a time that may lie weeks back
/// or ahead. One place instead of a format per screen. DateTextTests runs the cases of web/datetext.cases.json, the
/// same the web (web/dayyear.ts) and Android's DateText.kt run.
enum DateText {
    /// Formatters by locale, zone and template: making one per row on every redraw is slow.
    private static var formatters: [String: DateFormatter] = [:]
    private static let lock = NSLock()

    /// `zone` defaults to Calendar.current's everywhere: the zone the day rules count in (TodoRules, stamp), so a time
    /// and its day never disagree.
    private static func string(_ d: Date, template: String, locale: Locale, zone: TimeZone) -> String {
        let key = "\(locale.identifier)|\(zone.identifier)|\(template)"
        lock.lock(); defer { lock.unlock() }
        let f = formatters[key] ?? {
            let f = DateFormatter()
            f.locale = locale
            f.timeZone = zone
            f.setLocalizedDateFormatFromTemplate(template)
            formatters[key] = f
            return f
        }()
        return f.string(from: d)
    }

    /// The day and month ("24 Dec"; German writes the day with a dot, "24. Dez."), with the year when `year`.
    static func day(_ d: Date, year: Bool = false, locale: Locale = L10n.shared.locale, zone: TimeZone = Calendar.current.timeZone) -> String {
        string(d, template: year ? "dMMMyyyy" : "dMMM", locale: locale, zone: zone)
    }

    /// The short weekday ("Tue", "Di", "mar.", "mar").
    static func weekday(_ d: Date, locale: Locale = L10n.shared.locale, zone: TimeZone = Calendar.current.timeZone) -> String {
        string(d, template: "EEE", locale: locale, zone: zone)
    }

    /// The time on the 24-hour clock ("09:30"), as every language the app speaks writes it.
    static func time(_ d: Date, zone: TimeZone = Calendar.current.timeZone) -> String {
        string(d, template: "HHmm", locale: Locale(identifier: "en_GB"), zone: zone)
    }

    /// "09:30" today, "Tue 09:30" within six days before or after, else the day and time ("24 Dec 09:30", "3 Jan 2027
    /// 09:30" in another year). For a time weeks away (a Bot's next run or first check, an old list), where "Tue 09:30"
    /// would read as this week's. `zone`: the days and time of that zone (a Bot's own), else the phone's.
    static func stamp(_ d: Date, now: Date = Date(), locale: Locale = L10n.shared.locale, zone: TimeZone = Calendar.current.timeZone) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let days = abs(cal.dateComponents([.day], from: cal.startOfDay(for: now), to: cal.startOfDay(for: d)).day ?? 0)
        if days == 0 { return time(d, zone: zone) }
        if days < 7 { return "\(weekday(d, locale: locale, zone: zone)) \(time(d, zone: zone))" }
        let year = cal.component(.year, from: d) != cal.component(.year, from: now)
        return "\(day(d, year: year, locale: locale, zone: zone)) \(time(d, zone: zone))"
    }
}
