import Foundation

/// What a model lets the person set besides the model itself (web/modeloptions.ts): a select (Reasoning, Service tier,
/// …) or a switch (Fast mode, Ultracode). The server sends them with each model (`GET /api/models`, `options`); a task
/// keeps its picks in `traits` and the `traits` task action sets them. The rules are the web's `currentValue`,
/// `validTraits`, `nextTraits`, `reasoningOf` and `triggerDetail`, tested with web/modeloptions.cases.json (ModelOptionsTests,
/// and Android's ModelOptionsTest): change them together.
enum ModelOptions {
    /// A pick: a choice id or on/off.
    enum Value: Codable, Equatable, Hashable {
        case choice(String)
        case on(Bool)
        init(from decoder: Decoder) throws {
            let c = try decoder.singleValueContainer()
            if let b = try? c.decode(Bool.self) { self = .on(b) } else { self = .choice(try c.decode(String.self)) }
        }
        func encode(to encoder: Encoder) throws {
            var c = encoder.singleValueContainer()
            switch self { case .choice(let s): try c.encode(s); case .on(let b): try c.encode(b) }
        }
        var string: String? { if case .choice(let s) = self { return s }; return nil }
        var isOn: Bool { self == .on(true) }
    }
    typealias Traits = [String: Value]

    struct Choice: Codable, Equatable { var id: String; var label: String; var description: String?; var isDefault: Bool? }
    struct Descriptor: Codable, Equatable {
        var id: String
        var label: String
        var description: String?
        var type: String  // "select" or "boolean"
        var options: [Choice]?
        var promptInjectedValues: [String]?
        var role: String?
        var isSelect: Bool { type == "select" }
        var choices: [Choice] { options ?? [] }
    }

    static let reasoningIds = ["effort", "reasoningEffort", "reasoning", "thought_level", "thinking_level", "variant"]
    static let barIds = ["serviceTier", "fastMode", "ultracode"]

    /// The value in effect: the task's pick when the model offers it, else the model's default.
    static func current(_ d: Descriptor, _ traits: Traits?) -> Value {
        let v = traits?[d.id]
        if !d.isSelect { return .on(v == .on(true)) }
        if let s = v?.string, d.choices.contains(where: { $0.id == s }) { return .choice(s) }
        return .choice(d.choices.first { $0.isDefault == true }?.id ?? d.choices.first?.id ?? "")
    }

    /// Only the picks this model offers (a model switch drops the rest).
    static func valid(_ options: [Descriptor], _ traits: Traits?) -> Traits {
        var out: Traits = [:]
        for d in options {
            guard let v = traits?[d.id] else { continue }
            switch v {
            case .on: if !d.isSelect { out[d.id] = v }
            case .choice(let s): if d.isSelect && d.choices.contains(where: { $0.id == s }) { out[d.id] = v }
            }
        }
        return out
    }

    /// The picks after setting one: a select's default and a switch's off are "no pick".
    static func next(_ options: [Descriptor], _ traits: Traits?, id: String, value: Value) -> Traits {
        var out = valid(options, traits)
        out[id] = value
        if let d = options.first(where: { $0.id == id }), d.isSelect, let def = d.choices.first(where: { $0.isDefault == true })?.id, value == .choice(def) { out[id] = nil }
        if value == .on(false) { out[id] = nil }
        return out
    }

    /// The model's reasoning control (Claude `effort`, Codex `reasoningEffort`, an ACP agent's `role: reasoning`).
    static func reasoning(_ options: [Descriptor]) -> Descriptor? {
        options.first { $0.isSelect && ($0.role == "reasoning" || reasoningIds.contains($0.id)) }
    }

    /// The words after the model name: "Medium", "High · Fast", "Ultracode" (English; translate each part).
    static func detail(_ options: [Descriptor], _ traits: Traits?) -> String {
        var parts: [String] = []
        let has = { (id: String) in options.contains { $0.id == id } }
        if traits?["ultracode"] == .on(true) && has("ultracode") { parts.append("Ultracode") }  // i18n-ignore: translated where shown
        else if let r = reasoning(options), let s = current(r, traits).string { parts.append(r.choices.first { $0.id == s }?.label ?? "") }
        if let tier = options.first(where: { $0.id == "serviceTier" && $0.isSelect }), let v = current(tier, traits).string, v != "default" {
            parts.append(tier.choices.first { $0.id == v }?.label ?? v)
        }
        if traits?["fastMode"] == .on(true) && has("fastMode") { parts.append("Fast") }  // i18n-ignore: translated where shown
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}
