import SwiftUI

/// Visual activity state for a Bot's round Dreamshift avatar (matches web/BotFace.tsx).
enum BotAvatarState: Equatable {
    case idle
    case working
    case question
    case passkey
    case error
    case limit
    case done
    case sleep

    static func from(mark: RowStatus.Mark) -> BotAvatarState {
        switch mark {
        case .working: return .working
        case .question: return .question
        case .passkey: return .passkey
        case .error: return .error
        case .limit: return .limit
        case .done: return .done
        case .workflow, .later: return .sleep
        case .archived, .idle: return .idle
        }
    }

    static func from(bot b: BotStats) -> BotAvatarState {
        if b.working { return .working }
        if b.stuck != nil { return .error }
        if b.needsYou { return .question }
        if b.nextWake != nil { return .sleep }
        return .idle
    }
}

/// A Bot's face format ("g:<glyph>:<color>", color optional; default Dreamshift Corona "g:smile").
/// Matches web/BotFace.tsx: a round pastel head left of centre with a sunrise light in the Bot's own colour on the
/// upper right of its rim (the light of the Dreamshift icon), expressive eyes/mouth and a status badge on the upper right.
enum BotGlyph {
    static let defaultFace = "g:smile"

    static let all: [(name: String, symbol: String)] = [
        ("flask", "flask"), ("coffee", "cup.and.saucer"), ("bell", "bell"), ("calendar", "calendar"), ("checklist", "checklist"),
        ("timer", "timer"), ("note", "note.text"), ("heart", "heart"), ("bolt", "bolt"),
        ("star", "star"), ("smile", "face.smiling"), ("ghost", "eyes"), ("owl", "bird"), ("sun", "sun.max"),
        ("moon", "moon.stars"), ("cloud", "cloud"), ("home", "house"), ("gift", "gift"), ("ticket", "ticket"),
        ("book", "book"), ("cap", "graduationcap"), ("atom", "atom"), ("dna", "point.3.connected.trianglepath.dotted"),
        ("planet", "globe.europe.africa"), ("bulb", "lightbulb"), ("palette", "paintpalette"), ("brush", "paintbrush.pointed"),
        ("inbox", "tray"),
    ]

    /// Legacy color palette (kept for compatibility).
    static let colors: [(id: String, color: Color)] = [
        ("red", Color(red: 0.84, green: 0.35, blue: 0.33)), ("orange", Color(red: 0.85, green: 0.47, blue: 0.29)),
        ("yellow", Color(red: 0.90, green: 0.66, blue: 0.25)), ("green", Color(red: 0.40, green: 0.62, blue: 0.31)),
        ("teal", Color(red: 0.33, green: 0.60, blue: 0.54)), ("blue", Color(red: 0.36, green: 0.56, blue: 0.85)),
        ("purple", Color(red: 0.48, green: 0.40, blue: 0.80)), ("pink", Color(red: 0.76, green: 0.35, blue: 0.52)),
    ]

    /// One Bot colour of web/css/bots-parts.css (`.rim-v-c`): the face in the light and the dark theme and the sunrise light.
    struct Tint {
        let id: String
        let face: UInt32
        let faceDark: UInt32
        let light: UInt32
    }

    /// Settings palette ("" = the default, pastel Dreamshift Corona; "orange" reads Amber, the id stays for saved faces).
    // design-lint: allow Bot face palette, the hex values of web/css/bots-parts.css
    static let tints: [Tint] = [
        Tint(id: "", face: 0xFDC9A4, faceDark: 0xF2A172, light: 0xF56E1E),
        Tint(id: "teal", face: 0xA9E8DC, faceDark: 0x74D4C4, light: 0x14B8A6),
        Tint(id: "blue", face: 0xBFD8F8, faceDark: 0x8AB8EC, light: 0x3B82F6),
        Tint(id: "purple", face: 0xD4CAF6, faceDark: 0xB2A2EB, light: 0x8B5CF6),
        Tint(id: "pink", face: 0xF4C4DA, faceDark: 0xE695B8, light: 0xEC4899),
        Tint(id: "red", face: 0xF5C6C2, faceDark: 0xEA948D, light: 0xEF4444),
        Tint(id: "orange", face: 0xF9D49B, faceDark: 0xE3B060, light: 0xD97706),
        Tint(id: "yellow", face: 0xF7E3A8, faceDark: 0xE9C86F, light: 0xEAB308),
    ]

    /// The picker's swatches: the face in each theme and the sunrise light.
    static let pastelChoices: [(id: String, light: Color, dark: Color, glow: Color)] = tints.map {
        (id: $0.id, light: BotGlyph.color(BotGlyph.rgb($0.face)), dark: BotGlyph.color(BotGlyph.rgb($0.faceDark)), glow: BotGlyph.color(BotGlyph.rgb($0.light)))
    }

    /// The eyes and mouth on every pastel face.
    static let ink = BotGlyph.color(BotGlyph.rgb(0x18181B))

    typealias RGB = (r: Double, g: Double, b: Double)

    static func rgb(_ hex: UInt32) -> RGB {
        (r: Double((hex >> 16) & 0xFF) / 255, g: Double((hex >> 8) & 0xFF) / 255, b: Double(hex & 0xFF) / 255)
    }

    /// `color-mix(in srgb, a share, b)`.
    static func mix(_ a: RGB, _ share: Double, _ b: RGB) -> RGB {
        (r: a.r * share + b.r * (1 - share), g: a.g * share + b.g * (1 - share), b: a.b * share + b.b * (1 - share))
    }

    static func color(_ c: RGB) -> Color {
        Color(.sRGB, red: c.r, green: c.g, blue: c.b, opacity: 1) // design-lint: allow Bot face palette of web/css/bots-parts.css
    }

    static func parse(_ face: String) -> (glyph: String, color: String)? {
        let p = face.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard p.count >= 2, p[0] == "g", !p[1].isEmpty else { return nil }
        return (all.contains(where: { $0.name == p[1] }) ? p[1] : "star", p.count > 2 ? p[2] : "")
    }

    static func colorId(_ face: String) -> String {
        guard let c = parse(face)?.color else { return "" }
        if c == "green" || c == "mint" { return "" }
        return tints.contains(where: { $0.id == c }) ? c : ""
    }

    static func tint(for face: String) -> Tint {
        let id = colorId(face)
        return tints.first(where: { $0.id == id }) ?? tints[0]
    }

    /// The face colours of one theme: `face`, the rim's `base` (45 % light into the face), the `light` and its bright `tip`.
    static func faceColors(for face: String, dark: Bool) -> (face: Color, base: Color, light: Color, tip: Color) {
        let t = tint(for: face)
        let f = rgb(dark ? t.faceDark : t.face)
        let l = rgb(t.light)
        return (color(f), color(mix(l, 0.45, f)), color(l), color(mix(l, 0.25, (r: 1.0, g: 1.0, b: 1.0))))
    }

    static func fillColor(for face: String, dark: Bool) -> Color { faceColors(for: face, dark: dark).face }

    /// The Bot's own colour (its sunrise light).
    static func lightColor(for face: String) -> Color { color(rgb(tint(for: face).light)) }

    /// The picker's name of a colour id.
    static func colorName(_ id: String) -> String {
        switch id {
        case "": return tr("Default")
        case "orange": return tr("Amber")
        default: return tr(id)
        }
    }

    static func make(_ glyph: String, _ color: String) -> String { color.isEmpty ? "g:\(glyph)" : "g:\(glyph):\(color)" }
    /// The face as text for titles: empty for a drawn glyph.
    static func text(_ face: String) -> String { parse(face) == nil ? face : "" }
    /// "face name" for a title (a glyph has no text form: just the name).
    static func title(_ face: String, _ name: String) -> String { [text(face), name].filter { !$0.isEmpty }.joined(separator: " ") }
}

/// Round Dreamshift Bot avatar (web/BotFace.tsx `Rim`, viewBox 64): the pastel head left of centre, its rim in a soft
/// base colour with the sunrise light on the upper right, expressive eyes/mouth and the status badge on the upper right.
/// Working: the light travels once around the head every two beats and the head bobs; Reduce Motion keeps it still.
struct BotFaceView: View {
    let face: String
    var size: CGFloat = 24
    var state: BotAvatarState = .idle
    var blinking = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The working beat (one bob); the light turns once per two beats, as web `calc(var(--beat) * 2)`.
    private static let beat = 1.65
    /// The head's centre in the 64 box (web draws it at 35,33 inside `translate(-6 0)`).
    static let head = CGPoint(x: 29, y: 33)
    /// The status badge's centre in the 64 box (web `StateBadge` cx, cy).
    static let badge = CGPoint(x: 51.6, y: 22.6)

    var body: some View {
        ZStack {
            if state == .working && !reduceMotion {
                TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { ctx in
                    let t = ctx.date.timeIntervalSinceReferenceDate
                    let phase = t * (2 * .pi / Self.beat)
                    let dx = CGFloat(sin(phase)) * (size * 0.055)
                    let dy = CGFloat(-abs(cos(phase * 0.5)) * 0.07 + 0.02) * size
                    let tilt = Angle.degrees(sin(phase) * 4.0)
                    let turn = Angle.radians(t.truncatingRemainder(dividingBy: 2 * Self.beat) / (2 * Self.beat) * 2 * .pi)
                    headCanvas(turn: turn)
                        .offset(x: dx, y: dy)
                        .rotationEffect(tilt)
                }
            } else {
                headCanvas(turn: .zero)
            }
            badgeView
        }
        .frame(width: size, height: size)
    }

    private var hasBadge: Bool {
        switch state {
        case .question, .passkey, .error, .limit, .done, .sleep: return true
        case .idle, .working: return false
        }
    }

    /// The badge's status kind: the chat list's own icon and colour (StatusMark in Parts.swift).
    private var badgeKind: StatusKind? {
        switch state {
        case .question: return .ask
        case .passkey: return .approve
        case .error: return .failed
        case .limit: return .limit
        case .done: return .done
        default: return nil
        }
    }

    @ViewBuilder private var badgeView: some View {
        if hasBadge {
            let k = size / 64
            if let kind = badgeKind {
                // web: the 24 box scaled by 0.94 × 1.48; knockout disc r 11.8, the icon's circle r 10 plus its stroke.
                let scale = 0.94 * 1.48
                ZStack {
                    Circle().fill(Palette.bg)
                        .frame(width: 23.6 * scale * k, height: 23.6 * scale * k)
                    Image(systemName: kind.symbol)
                        .resizable()
                        .scaledToFit()
                        .fontWeight(.semibold)
                        .foregroundStyle(kind.color)
                        .frame(width: 22 * scale * k, height: 22 * scale * k)
                }
                .position(x: Self.badge.x * k, y: Self.badge.y * k)
            } else {
                sleepBadge
            }
        }
    }

    /// zZ on the upper right, each letter with a knockout outline in the background colour (web `bot-state-sleep`).
    private var sleepBadge: some View {
        Canvas { ctx, sz in
            let s = min(sz.width, sz.height) / 64.0
            let ox = (sz.width - 64 * s) / 2
            let oy = (sz.height - 64 * s) / 2
            let k = 0.94 * s
            let c = CGPoint(x: ox + Self.badge.x * s, y: oy + Self.badge.y * s)
            func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: c.x + x * k, y: c.y + y * k) }
            var small = Path()
            small.move(to: p(-10, 2)); small.addLine(to: p(-1.5, 2)); small.addLine(to: p(-10, 11)); small.addLine(to: p(-1.5, 11))
            var big = Path()
            big.move(to: p(0.5, -10)); big.addLine(to: p(10.5, -10)); big.addLine(to: p(0.5, 0.5)); big.addLine(to: p(10.5, 0.5))
            for z in [small, big] {
                ctx.stroke(z, with: .color(Palette.bg), style: StrokeStyle(lineWidth: 6.8 * k, lineCap: .round, lineJoin: .round))
                ctx.stroke(z, with: .color(Palette.inkMuted), style: StrokeStyle(lineWidth: 3.1 * k, lineCap: .round, lineJoin: .round))
            }
        }
        .allowsHitTesting(false)
    }

    private func headCanvas(turn: Angle) -> some View {
        let colors = BotGlyph.faceColors(for: face, dark: scheme == .dark)
        let ink = BotGlyph.ink
        let asleep = state == .sleep

        return Canvas { ctx, sz in
            let s = min(sz.width, sz.height) / 64.0
            let ox = (sz.width - 64 * s) / 2
            let oy = (sz.height - 64 * s) / 2
            func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: ox + x * s, y: oy + y * s) }
            func circle(_ r: CGFloat) -> Path {
                let c = p(Self.head.x, Self.head.y)
                return Path(ellipseIn: CGRect(x: c.x - r * s, y: c.y - r * s, width: 2 * r * s, height: 2 * r * s))
            }
            func line(_ w: CGFloat) -> StrokeStyle { StrokeStyle(lineWidth: w * s, lineCap: .round, lineJoin: .round) }

            var head = ctx
            head.opacity = asleep ? 0.82 : 1
            head.drawLayer { h in
                // 1. Pastel face and the rim's base colour all around.
                h.fill(circle(22.5), with: .color(colors.face))
                h.stroke(circle(22.5), with: .color(colors.base), lineWidth: 3 * s)

                // 2. The sunrise light: a gradient from nothing (lower left) to the bright tip (upper right), with a soft glow.
                var light = h
                light.opacity = asleep ? 0.6 : 1
                light.drawLayer { l in
                    let c = p(Self.head.x, Self.head.y)
                    l.translateBy(x: c.x, y: c.y)
                    l.rotate(by: turn)
                    l.translateBy(x: -c.x, y: -c.y)
                    let gradient = Gradient(stops: [
                        .init(color: colors.light.opacity(0), location: 0.25),
                        .init(color: colors.light, location: 0.6),
                        .init(color: colors.tip, location: 1),
                    ])
                    let shading = GraphicsContext.Shading.linearGradient(gradient, startPoint: p(9, 53), endPoint: p(49, 13))
                    var glow = l
                    glow.opacity = 0.55
                    glow.addFilter(.blur(radius: 1 * s))
                    glow.stroke(circle(23), with: shading, lineWidth: 5 * s)
                    l.stroke(circle(22.5), with: shading, lineWidth: 4.6 * s)
                }

                // 3. Eyes.
                switch state {
                case .sleep, .done:
                    let cy: CGFloat = state == .sleep ? 36.3 : 26.7
                    var eyes = Path()
                    eyes.move(to: p(18.6, 32.5)); eyes.addQuadCurve(to: p(25.4, 32.5), control: p(22, cy))
                    eyes.move(to: p(32.6, 32.5)); eyes.addQuadCurve(to: p(39.4, 32.5), control: p(36, cy))
                    h.stroke(eyes, with: .color(ink), style: line(3.8))
                default:
                    let ew: CGFloat = 5.5
                    let eh: CGFloat = blinking ? 3.6 : 10
                    let ey: CGFloat = 29.6 - eh / 2
                    for ex in [CGFloat(20.5), 32] {
                        let r = CGRect(x: ox + ex * s, y: oy + ey * s, width: ew * s, height: eh * s)
                        h.fill(RoundedRectangle(cornerRadius: ew * s / 2).path(in: r), with: .color(ink))
                    }
                }

                // 4. Mouth.
                switch state {
                case .sleep:
                    var m = Path()
                    m.move(to: p(25.4, 42)); m.addLine(to: p(32.6, 42))
                    h.stroke(m, with: .color(ink), style: line(3.3))
                case .error, .limit:
                    var m = Path()
                    m.move(to: p(24.2, 43.4)); m.addQuadCurve(to: p(33.8, 43.4), control: p(29, 39.2))
                    h.stroke(m, with: .color(ink), style: line(3.6))
                case .question, .passkey:
                    let c = p(29, 42)
                    let r = 2.9 * s
                    h.fill(Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r)), with: .color(ink))
                default:
                    var m = Path()
                    m.move(to: p(24, 40.4)); m.addQuadCurve(to: p(34, 40.4), control: p(29, 45.6))
                    h.stroke(m, with: .color(ink), style: line(3.6))
                }
            }
        }
    }
}

/// Settings-only Bot color picker (8 pastel swatches, circle-only; matches web/BotDetails.tsx).
struct BotFacePicker: View {
    @Binding var face: String
    @Environment(\.colorScheme) private var scheme
    private var currentColor: String { BotGlyph.colorId(face) }

    var body: some View {
        let isDark = scheme == .dark
        HStack(spacing: 10) {
            ForEach(BotGlyph.pastelChoices, id: \.id) { c in
                let active = currentColor == c.id
                Button {
                    face = BotGlyph.make("smile", c.id)
                } label: {
                    Circle()
                        .fill(isDark ? c.dark : c.light)
                        .frame(width: 28, height: 28)
                        .overlay(
                            Circle()
                                .stroke(active ? Palette.ink : Palette.line, lineWidth: active ? 2.2 : 1)
                                .padding(active ? -2.5 : 0)
                        )
                }
                .buttonStyle(.plain)
                .accessibilityLabel(BotGlyph.colorName(c.id))
            }
        }
        .frame(maxWidth: .infinity)
    }
}
