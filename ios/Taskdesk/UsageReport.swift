import SwiftUI

/// Settings › AI cost of the web (web/Usage.tsx) on the phone: what you pay (plans + pay per use), by provider, and the
/// work per day (stacked by provider), per person (admins on a shared server) and per task, from GET /api/usage (read only; admins
/// see everyone, others their own tasks). The split comes from the server (server/usagelog.ts `costSplit`). By provider
/// has the web's Pick plan for a Claude account whose plan Anthropic does not say (POST /api/usage/plan; admins, or the
/// single person outside a shared server), and a task of Per task opens it. The pure parts (`UsageReport`) are tested in UsageReportTests.swift.
struct UsageSummary: Codable {
    struct Total: Codable { var cost: Double; var paid: Double; var perUse: Double?; var subscriptions: Double?; var calls: Double; var tokens: Double? }
    struct Fee: Codable, Identifiable {
        var id: String
        var vendor: String?
        var label: String
        var owner: String?
        var plan: String?
        var planName: String?
        /// api: the vendor says so; manual: picked by hand (maybe out of date).
        var source: String?
        var setAt: Double?
        var setBy: String?
        var monthly: Double?
        var inPeriod: Double
    }
    /// `stale`: the list is older than 3 days (every refresh failed); its last prices still count, with a note.
    struct PlanList: Codable {
        /// One plan of the vendor's price list (server/fees.ts): what Pick plan offers.
        struct Plan: Codable, Identifiable { var id: String; var name: String; var monthly: Double }
        var source: String; var fetched: Double?; var error: String?; var stale: Bool?; var list: [Plan]?
    }
    /// One provider (server/usagelog.ts `ProviderCost`): `paidAs` subscription, perUse, mixed or local.
    struct Provider: Codable, Identifiable { var kind: String; var label: String; var paidAs: String; var cost: Double; var share: Double; var calls: Double?; var value: Double?; var id: String { kind } }
    struct Day: Codable, Identifiable { var day: String; var cost: Double; var byProvider: [String: Double]; var id: String { day } }
    struct Share: Codable, Identifiable { var id: String; var label: String; var person: String?; var cost: Double; var share: Double }

    struct Breakdown: Codable { var perDay: [Day]; var perPerson: [Share]; var perTask: [Share] }

    var days: Int
    var scope: String?
    var total: Total
    var fees: [Fee]?
    var feesEditable: Bool?
    var plans: [String: PlanList]?
    // Older servers have no split: the page then shows only the total.
    var providers: [Provider]?
    var perDay: [Day]?
    var perPerson: [Share]?
    var perTask: [Share]?
    var otherAgents: [String]?
    var actual: Breakdown?
    var plansPending: Bool?

    func showing(actual showActual: Bool) -> Self {
        guard let actual else { return self }
        var copy = self
        if showActual {
            copy.perDay = actual.perDay
            copy.perPerson = actual.perPerson
            copy.perTask = actual.perTask
        } else {
            copy.providers = providers?.map { p in
                var row = p
                row.cost = p.value ?? 0
                row.share = total.cost > 0 ? row.cost / total.cost : 0
                return row
            }.sorted {
                if ($0.paidAs == "local") != ($1.paidAs == "local") { return $1.paidAs == "local" }
                return $0.cost > $1.cost
            }
        }
        return copy
    }
}

/// The page's words and numbers, the same rules as web/Usage.tsx.
enum UsageReport {
    static let vendorName: [String: String] = ["claude": "Anthropic", "openai": "OpenAI", "google": "Google"]
    /// How many tasks show before "Show more".
    static let tasksFirst = 5

    static func money(_ x: Double) -> String {
        if x >= 1000 { return "$" + Int(x.rounded()).formatted(.number.locale(Locale(identifier: "en_US"))) }
        if x == x.rounded() { return "$\(Int(x))" }
        return String(format: "$%.2f", x)
    }
    static func pct(_ x: Double) -> String { "\(Int((x * 100).rounded())) %" }

    /// A day in the app's language, like the web's `toLocaleDateString(uiLocale())`.
    static func dateText(_ ms: Double) -> String {
        Date(timeIntervalSince1970: ms / 1000).formatted(Date.FormatStyle(date: .numeric, time: .omitted).locale(L10n.shared.locale))
    }

    /// The badge of a provider row.
    static func paidAs(_ p: UsageSummary.Provider) -> String {
        switch p.paidAs {
        case "perUse": return tr("Pay per use")
        case "mixed": return tr("Plan + per use")
        case "local": return tr("Local")
        default: return tr("Subscription")
        }
    }

    /// A provider's cost: Free for a local model.
    static func cost(_ p: UsageSummary.Provider) -> String { p.paidAs == "local" ? tr("Free") : money(p.cost) }

    /// The Claude row needs a plan nobody knows yet (picked on the web).
    static func planUnknown(_ s: UsageSummary, kind: String) -> Bool {
        kind == "claude" && (s.fees ?? []).contains { ($0.vendor ?? "claude") == "claude" && $0.plan == nil } && s.plans?["claude"]?.error == nil
    }

    /// The Claude accounts whose plan the person may pick here (web Usage.tsx `editable`): only where they may set plans
    /// and the price list reads, and not those whose plan Anthropic says.
    static func editable(_ s: UsageSummary) -> [UsageSummary.Fee] {
        guard s.feesEditable == true, s.plans?["claude"]?.error == nil else { return [] }
        return (s.fees ?? []).filter { ($0.vendor ?? "claude") == "claude" && $0.source != "api" }
    }

    /// A task of Per task that opens: a real task id (the demo's and the outside rows have a colon).
    static func opens(_ t: UsageSummary.Share) -> Bool { !t.id.contains(":") }

    /// What may be wrong with the plan prices (web `planNotes`): a vendor's page that can't be read, an old price list,
    /// Claude accounts without a known plan. Empty when all is well: then the page shows no note.
    static func planNotes(_ s: UsageSummary) -> [String] {
        let fees = s.fees ?? []
        var used: [String] = []
        for f in fees where !used.contains(f.vendor ?? "claude") { used.append(f.vendor ?? "claude") }
        var notes = used.filter { s.plans?[$0]?.error != nil }.map { v in
            tr("Plan prices can't be read from {source} right now ({error}). {vendor} subscriptions don't count until an update fixes it.", ["source": s.plans?[v]?.source ?? v, "error": s.plans?[v]?.error ?? "", "vendor": vendorName[v] ?? v])
        }
        for v in used {
            guard let p = s.plans?[v], p.stale == true, let at = p.fetched else { continue }
            notes.append(tr("Prices from {date}, the pricing page could not be read ({source}). {vendor} subscriptions count at the last known prices.", ["date": dateText(at), "source": p.source, "vendor": vendorName[v] ?? v]))
        }
        if planUnknown(s, kind: "claude") {
            notes.append(s.feesEditable == true
                ? tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. Pick it for each, so the page knows what you pay.")
                : tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. An admin can pick it here."))
        }
        return notes
    }

    /// The tasks the page lists: those that cost something, the first five unless all are shown.
    static func tasks(_ s: UsageSummary, all: Bool) -> [UsageSummary.Share] {
        let list = (s.perTask ?? []).filter { $0.cost > 0 }
        return all ? list : Array(list.prefix(tasksFirst))
    }

    /// Per person only for an admin with several people (as on the web).
    static func people(_ s: UsageSummary) -> [UsageSummary.Share] {
        s.scope == "all" && (s.perPerson ?? []).count > 1 ? s.perPerson ?? [] : []
    }

    /// The day's split, read out for VoiceOver (the web's hover tip): "Dec 10: $3.69 · Claude $3.18 · …".
    static func dayText(_ d: UsageSummary.Day, _ s: UsageSummary) -> String {
        let parts = (s.providers ?? []).filter { (d.byProvider[$0.kind] ?? 0) > 0 }.map { "\($0.label) \(money(d.byProvider[$0.kind]!))" }
        return ([String(d.day.suffix(5)) + ": " + money(d.cost)] + parts).joined(separator: " · ")
    }

    /// `YYYY-MM` of now (UTC, like the ledger's days) and the month `by` steps away.
    static func monthOf(_ d: Date = Date()) -> String {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        let m = c.dateComponents([.year, .month], from: d)
        return String(format: "%04d-%02d", m.year ?? 2026, m.month ?? 1)
    }
    static func shiftMonth(_ m: String, _ by: Int) -> String {
        let y = Int(m.prefix(4)) ?? 2026, mo = Int(m.suffix(2)) ?? 1
        let n = y * 12 + (mo - 1) + by
        return String(format: "%04d-%02d", n / 12, n % 12 + 1)
    }
}

struct UsageReportView: View {
    @EnvironmentObject var store: Store
    /// 7, 30, or 0 for a calendar month.
    @State private var days = 30
    @State private var month = UsageReport.monthOf()
    @State private var summary: UsageSummary?
    @State private var error: String?
    @State private var actual = true
    @State private var loading = true
    @State private var retry = 0
    @State private var loadID = UUID()
    @State private var allTasks = false
    private typealias U = SettingsTree.Usage

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 18) {
                Picker(tr("Period"), selection: $days) {
                    Text(tr("{n} days", ["n": 7])).tag(7)
                    Text(tr("{n} days", ["n": 30])).tag(30)
                    Text(tr("Month")).tag(0)
                }
                .pickerStyle(.segmented)
                if days == 0 { monthStepper }
                if summary?.actual != nil {
                    Picker(tr("Cost basis"), selection: $actual) {
                        Text(tr("Actual cost")).tag(true)
                        Text(tr("List price")).tag(false)
                    }
                    .pickerStyle(.segmented)
                }
                if let error {
                    Label(error, systemImage: "wifi.exclamationmark").font(.footnote).foregroundStyle(Palette.danger)
                    Button(tr("Retry")) { retry += 1 }
                }
                if loading {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                } else if let s = summary {
                    content(s.showing(actual: actual))
                }
            }
            .padding(16)
        }
        .background(Palette.bg)
        .refreshable { await load() }
        .task(id: "\(days)|\(month)|\(retry)") { await load() }
        .navigationTitle(tr(SettingsTree.entry("usage").key))
        .navigationBarTitleDisplayMode(.inline)
    }

    private var monthStepper: some View {
        let now = UsageReport.monthOf()
        return HStack(spacing: 12) {
            Button { month = UsageReport.shiftMonth(month, -1) } label: { Image(systemName: "chevron.left") }
                .accessibilityLabel(tr("Previous month"))
            Text(monthName(month)).font(.subheadline.weight(.semibold)).frame(minWidth: 140)
            Button { month = UsageReport.shiftMonth(month, 1) } label: { Image(systemName: "chevron.right") }
                .accessibilityLabel(tr("Next month"))
                .disabled(month >= now)
            Spacer()
            if month != now { Button(tr("This month")) { month = now }.font(.subheadline) }
        }
        .tint(Palette.ink)
    }

    private func monthName(_ m: String) -> String {
        var c = DateComponents()
        c.year = Int(m.prefix(4)); c.month = Int(m.suffix(2)); c.day = 15
        let d = Calendar(identifier: .gregorian).date(from: c) ?? Date()
        return d.formatted(Date.FormatStyle().month(.wide).year().locale(L10n.shared.locale))
    }

    @ViewBuilder private func content(_ s: UsageSummary) -> some View {
        let notes = actual && s.plansPending != true ? UsageReport.planNotes(s) : []
        ReportGroup(title: actual ? tr(U.whatYouPay) : tr("Value at API prices"), note: notes.isEmpty ? nil : notes.joined(separator: " ")) {
            VStack(alignment: .leading, spacing: 4) {
                Text(UsageReport.money(actual ? s.total.paid : s.total.cost))
                    .font(.largeTitle.weight(.bold).monospacedDigit()).foregroundStyle(Palette.ink)
                if actual {
                    Text(tr("Plans {plans} + pay per use {perUse}", ["plans": UsageReport.money(s.total.subscriptions ?? 0), "perUse": UsageReport.money(s.total.perUse ?? s.total.paid)]))
                        .font(.subheadline.monospacedDigit()).foregroundStyle(Palette.ink)
                    if s.actual == nil {
                        Text(tr("At pay-per-token API prices this work would cost {cost}.", ["cost": UsageReport.money(s.total.cost)]))
                            .font(.subheadline).foregroundStyle(Palette.inkMuted)
                    }
                    if s.plansPending == true && error == nil {
                        Text(tr("Updating subscription costs…")).font(.footnote).foregroundStyle(Palette.inkMuted)
                    }
                }
            }
        }
        if let providers = s.providers, !providers.isEmpty {
            ReportGroup(title: tr(U.byProvider)) {
                ForEach(providers) { p in
                    ProviderRow(p: p, unknown: actual && s.plansPending != true && UsageReport.planUnknown(s, kind: p.kind))
                    if p.kind == "claude" {
                        ForEach(UsageReport.editable(s)) { f in PlanPick(fee: f, plans: s.plans?["claude"]?.list ?? []) { await load() } }
                    }
                }
            }
        }
        if let days = s.perDay, days.contains(where: { $0.cost > 0 }) {
            let tip = actual && s.actual != nil
                ? tr("Subscription fees are allocated by recorded usage. Fees without matching usage appear as unassigned.")
                : tr("Plans count at API prices here, so each day shows how much was done; pay per use counts as paid.")
            ReportGroup(title: tr(U.perDay), tip: tip) { DayChart(s: s, days: days) }
        }
        let people = UsageReport.people(s)
        if !people.isEmpty {
            ReportGroup(title: tr(U.perPerson)) {
                ForEach(people) { p in ShareRow(name: p.label, share: p.share, cost: p.cost) }
            }
        }
        let tasks = UsageReport.tasks(s, all: allTasks)
        if !tasks.isEmpty {
            ReportGroup(title: tr(U.perTask)) {
                ForEach(tasks) { t in
                    let name = t.id == "k:unassigned-plan" ? tr("Unassigned subscriptions") : t.label
                    if UsageReport.opens(t) {
                        // A tapped task opens (Settings closes), as on the web and Android.
                        Button { Push.shared.openTask = t.id } label: { ShareRow(name: name, share: t.share, cost: t.cost) }
                            .buttonStyle(.plain)
                    } else {
                        ShareRow(name: name, share: t.share, cost: t.cost)
                    }
                }
                if UsageReport.tasks(s, all: true).count > UsageReport.tasksFirst {
                    Button(allTasks ? tr("Show less") : tr("Show more")) { withAnimation(.snappy) { allTasks.toggle() } }
                        .font(.subheadline).tint(Palette.inkMuted)
                }
            }
        }
        NavigationLink { AIModelsView() } label: {
            Text(tr("Limits are on AI providers ›")).font(.subheadline).foregroundStyle(Palette.inkMuted)
        }
        if let other = s.otherAgents, !other.isEmpty {
            Text(tr("Not counted: {agents}. They report no usage.", ["agents": other.joined(separator: ", ")]))
                .font(.caption).foregroundStyle(Palette.inkFaint)
        }
    }

    private func load() async {
        guard let api = store.api else { return }
        let request = UUID()
        loadID = request
        let selectedDays = days
        let selectedMonth = days == 0 ? month : nil
        loading = true
        error = nil
        summary = nil
        do {
            let first = try await api.usage(days: selectedDays, month: selectedMonth)
            try Task.checkCancellation()
            guard request == loadID else { return }
            withAnimation(.snappy) { summary = first; loading = false }
            if first.plansPending == true {
                let complete = try await api.usage(days: selectedDays, month: selectedMonth, waitPlans: true)
                try Task.checkCancellation()
                guard request == loadID else { return }
                summary = complete
                if complete.plansPending == true { error = tr("Subscription costs are still unavailable.") }
            }
        } catch {
            if Task.isCancelled || request != loadID { return }
            loading = false
            self.error = summary == nil ? tr("Could not load the usage.") : tr("Subscription costs are still unavailable.")
        }
    }
}

private struct ReportGroup<Content: View>: View {
    let title: String
    /// Something to check (plan prices): in the warn colour.
    var note: String? = nil
    /// How to read the block, when it is not obvious: quiet.
    var tip: String? = nil
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            VStack(alignment: .leading, spacing: 12) { content }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .raisedCard()
            if let note { Label(note, systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(Palette.warn).fixedSize(horizontal: false, vertical: true) }
            if let tip { Text(tip).font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true) }
        }
    }
}

/// A thin share bar in a colour.
private struct ShareBar: View {
    let share: Double
    var color: Color = Palette.inkMuted
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.surfaceStrong)
                Capsule().fill(color).frame(width: g.size.width * min(1, max(0, share)))
            }
        }
        .frame(height: 4)
    }
}

/// One provider: its logo, name, how it is paid and its cost; a thin bar of its share under the name. No second line.
private struct ProviderRow: View {
    let p: UsageSummary.Provider
    let unknown: Bool
    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            ProviderLogo(key: p.kind, size: 16)
                .frame(width: 28, height: 28)
                .background(Palette.surfaceStrong, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(p.label).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                    Badge(text: UsageReport.paidAs(p), kind: "")
                    Spacer(minLength: 4)
                    if unknown { Image(systemName: "exclamationmark.triangle").font(.caption).foregroundStyle(Palette.warn).accessibilityLabel(tr("Plan unknown")) }
                    Text(UsageReport.cost(p)).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink)
                }
                if p.paidAs != "local" { ShareBar(share: p.share, color: Palette.provider(p.kind)) }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(tr("{share} of the total", ["share": UsageReport.pct(p.share)]))
    }
}

/// By provider › Pick plan: a Claude account's plan, picked by hand where Anthropic does not say it (web `PlanPick`).
private struct PlanPick: View {
    @EnvironmentObject var store: Store
    let fee: UsageSummary.Fee
    let plans: [UsageSummary.PlanList.Plan]
    let saved: () async -> Void
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Text(fee.label).font(.subheadline).foregroundStyle(Palette.inkMuted).lineLimit(1)
                Spacer(minLength: 4)
                Menu {
                    if fee.plan != nil { Button(tr("Unknown")) { Task { await pick(nil) } } }
                    ForEach(plans) { p in
                        Button(tr("{name} · {cost} a month", ["name": p.name, "cost": UsageReport.money(p.monthly)])) { Task { await pick(p.id) } }
                    }
                } label: {
                    Text(fee.planName ?? fee.plan ?? tr("Pick plan")).font(.subheadline.weight(.medium))
                }
                .disabled(plans.isEmpty)
            }
            if let error { Text(error).font(.caption).foregroundStyle(Palette.danger) }
            else if fee.plan != nil, let at = fee.setAt {
                Text(tr("Set by hand on {date}. Anthropic doesn't say which plan this account has, so it may have changed since (an upgrade or downgrade).", ["date": UsageReport.dateText(at)]))
                    .font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.leading, 38)
    }

    private func pick(_ plan: String?) async {
        guard let api = store.api else { return }
        do {
            try await api.setUsagePlan(account: fee.id, plan: plan)
            error = nil
            await saved()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct ShareRow: View {
    let name: String
    let share: Double
    let cost: Double
    var body: some View {
        HStack(spacing: 10) {
            Text(name).font(.subheadline).foregroundStyle(Palette.ink).lineLimit(1)
            Spacer(minLength: 4)
            ShareBar(share: share).frame(width: 64)
            Text(UsageReport.money(cost)).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink)
        }
        .accessibilityElement(children: .combine)
    }
}

/// One bar per day, stacked by provider (biggest at the bottom); no axis, a few day numbers under it.
private struct DayChart: View {
    let s: UsageSummary
    let days: [UsageSummary.Day]
    var body: some View {
        // 10 % headroom: the tallest day never touches the top.
        let max = (days.map(\.cost).max().flatMap { $0 > 0 ? $0 : nil } ?? 1) * 1.1
        let order = (s.providers ?? []).map(\.kind)
        let dense = days.count > 14
        HStack(alignment: .bottom, spacing: dense ? 2 : 5) {
            ForEach(Array(days.enumerated()), id: \.element.id) { i, d in
                VStack(spacing: 4) {
                    GeometryReader { g in
                        VStack(spacing: 0) {
                            Spacer(minLength: 0)
                            VStack(spacing: 1) {
                                ForEach(order.reversed().filter { (d.byProvider[$0] ?? 0) > 0 }, id: \.self) { k in
                                    Rectangle().fill(Palette.provider(k)).frame(height: g.size.height * (d.byProvider[k] ?? 0) / max)
                                }
                            }
                            .clipShape(UnevenRoundedRectangle(topLeadingRadius: 3, topTrailingRadius: 3))
                        }
                    }
                    .frame(height: 96)
                    let n = Int(d.day.suffix(2)) ?? 0
                    Text(!dense || n == 1 || n % 7 == 1 || i == days.count - 1 ? "\(n)" : " ").font(.system(size: 9).monospacedDigit()).foregroundStyle(Palette.inkFaint).lineLimit(1).fixedSize()
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(UsageReport.dayText(d, s))
            }
        }
    }
}
