import SwiftUI

/// A Bot's icon, like a project's icon in Claude Code for desktop: one thin outline glyph in one color, no tile. A face is
/// "g:<glyph>:<color>" (color optional); older Bots keep their emoji. The glyph names are the web's (`web/BotFace.tsx`).
enum BotGlyph {
    static let all: [(name: String, symbol: String)] = [
        ("flask", "flask"), ("coffee", "cup.and.saucer"), ("bell", "bell"), ("calendar", "calendar"), ("checklist", "checklist"),
        ("timer", "timer"), ("note", "note.text"), ("heart", "heart"), ("bolt", "bolt"),
        ("star", "star"), ("smile", "face.smiling"), ("ghost", "eyes"), ("owl", "bird"), ("sun", "sun.max"),
        ("moon", "moon.stars"), ("cloud", "cloud"), ("home", "house"), ("gift", "gift"), ("ticket", "ticket"),
        ("book", "book"), ("cap", "graduationcap"), ("atom", "atom"), ("dna", "point.3.connected.trianglepath.dotted"),
        ("planet", "globe.europe.africa"), ("bulb", "lightbulb"), ("palette", "paintpalette"), ("brush", "paintbrush.pointed"),
        ("inbox", "tray"),
    ]
    static let colors: [(id: String, color: Color)] = [
        ("red", Color(red: 0.84, green: 0.35, blue: 0.33)), ("orange", Color(red: 0.85, green: 0.47, blue: 0.29)),
        ("yellow", Color(red: 0.90, green: 0.66, blue: 0.25)), ("green", Color(red: 0.40, green: 0.62, blue: 0.31)),
        ("teal", Color(red: 0.33, green: 0.60, blue: 0.54)), ("blue", Color(red: 0.36, green: 0.56, blue: 0.85)),
        ("purple", Color(red: 0.48, green: 0.40, blue: 0.80)), ("pink", Color(red: 0.76, green: 0.35, blue: 0.52)),
    ]

    static func parse(_ face: String) -> (glyph: String, color: String)? {
        let p = face.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard p.count >= 2, p[0] == "g", !p[1].isEmpty else { return nil }
        // A glyph this build does not know (a newer one, or a typo) still draws an icon, never the raw "g:…" text.
        return (all.contains(where: { $0.name == p[1] }) ? p[1] : "star", p.count > 2 ? p[2] : "")
    }
    static func make(_ glyph: String, _ color: String) -> String { color.isEmpty ? "g:\(glyph)" : "g:\(glyph):\(color)" }
    /// The face as text for titles: empty for a drawn glyph.
    static func text(_ face: String) -> String { parse(face) == nil ? face : "" }
    /// "face name" for a title (a glyph has no text form: just the name).
    static func title(_ face: String, _ name: String) -> String { [text(face), name].filter { !$0.isEmpty }.joined(separator: " ") }
}

struct BotFaceView: View {
    let face: String
    var size: CGFloat = 22
    var body: some View {
        if let g = BotGlyph.parse(face), let s = BotGlyph.all.first(where: { $0.name == g.glyph })?.symbol {
            Image(systemName: s)
                .font(.system(size: size * 0.9, weight: .light)).symbolRenderingMode(.monochrome)
                .foregroundStyle(BotGlyph.colors.first(where: { $0.id == g.color })?.color ?? Palette.ink)
                .frame(width: size * 1.3, height: size * 1.3)
        } else {
            Text(face).font(.system(size: size)).fixedSize().frame(minWidth: size * 1.3)
        }
    }
}

/// The colors and glyphs to pick from (the desktop app's picker): a color row, then the glyph grid.
struct BotFacePicker: View {
    @Binding var face: String
    private var cur: (glyph: String, color: String) { BotGlyph.parse(face) ?? ("", "") }
    var body: some View {
        VStack(spacing: 14) {
            HStack(spacing: 10) {
                ForEach(BotGlyph.colors, id: \.id) { c in
                    Button { face = BotGlyph.make(cur.glyph.isEmpty ? "ghost" : cur.glyph, c.id) } label: {
                        Circle().fill(c.color).frame(width: 26, height: 26)
                            .overlay(Circle().stroke(Palette.ink, lineWidth: cur.color == c.id ? 2 : 0).padding(-3))
                    }.buttonStyle(.plain).accessibilityLabel(tr(c.id))
                }
                Button { face = BotGlyph.make(cur.glyph.isEmpty ? "ghost" : cur.glyph, "") } label: {
                    Image(systemName: "nosign").font(.system(size: 24)).foregroundStyle(Palette.inkMuted)
                }.buttonStyle(.plain).accessibilityLabel(tr("No color"))
            }
            Divider()
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: 14) {
                ForEach(BotGlyph.all, id: \.name) { g in
                    Button { face = BotGlyph.make(g.name, cur.color) } label: {
                        BotFaceView(face: BotGlyph.make(g.name, cur.color), size: 22)
                            .frame(width: 42, height: 42)
                            .background(RoundedRectangle(cornerRadius: 10).fill(cur.glyph == g.name ? Palette.ink.opacity(0.1) : .clear))
                    }.buttonStyle(.plain).accessibilityLabel(g.name)
                }
            }
        }
    }
}
