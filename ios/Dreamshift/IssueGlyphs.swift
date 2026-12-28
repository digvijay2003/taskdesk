import SwiftUI
import UIKit

/// The to-dos' status and priority marks, drawn like the web (web/Issues.tsx StatusIcon, PriorityIcon) and Android
/// (StatusGlyph, PriorityGlyph): SF Symbols have no three-quarter circle and no bars filled by priority, and the
/// look-alikes (chart.bar, chart.bar.xaxis, circle.righthalf.filled) read as something else.
enum IssueGlyph {
    /// Draws a status mark into a square of side `s`. `cut` clears the tick of done and the cross of canceled.
    static func drawStatus(_ status: String, in ctx: inout GraphicsContext, s: CGFloat, color: Color) {
        let r = s / 2, w = r * 0.22
        let ring = Path(ellipseIn: CGRect(x: w / 2, y: w / 2, width: s - w, height: s - w))
        switch status {
        case "backlog":
            ctx.stroke(ring, with: .color(color), style: StrokeStyle(lineWidth: w, dash: [r * 0.45, r * 0.35]))
        case "done", "canceled":
            ctx.fill(Path(ellipseIn: CGRect(x: 0, y: 0, width: s, height: s)), with: .color(color))
            var mark = Path()
            if status == "done" {
                mark.move(to: CGPoint(x: r * 0.55, y: r * 1.02))
                mark.addLine(to: CGPoint(x: r * 0.88, y: r * 1.35))
                mark.addLine(to: CGPoint(x: r * 1.45, y: r * 0.7))
            } else {
                mark.move(to: CGPoint(x: r * 0.62, y: r * 0.62)); mark.addLine(to: CGPoint(x: r * 1.38, y: r * 1.38))
                mark.move(to: CGPoint(x: r * 1.38, y: r * 0.62)); mark.addLine(to: CGPoint(x: r * 0.62, y: r * 1.38))
            }
            ctx.blendMode = .clear
            ctx.stroke(mark, with: .color(.black), style: StrokeStyle(lineWidth: w * 1.1, lineCap: .round, lineJoin: .round))
            ctx.blendMode = .normal
        default:
            ctx.stroke(ring, with: .color(color), lineWidth: w)
            // In progress: half filled; in review: three quarters (web and Android alike).
            let sweep: Double = status == "progress" ? 180 : status == "review" ? 270 : 0
            if sweep > 0 {
                let inner = r * 0.55
                var pie = Path()
                pie.move(to: CGPoint(x: r, y: r))
                pie.addArc(center: CGPoint(x: r, y: r), radius: inner, startAngle: .degrees(-90), endAngle: .degrees(-90 + sweep), clockwise: false)
                pie.closeSubpath()
                ctx.fill(pie, with: .color(color))
            }
        }
    }

    /// Draws a priority mark: a red "!" square (urgent), three rising bars with 3, 2 or 1 filled (high, medium,
    /// low), three short dashes (none).
    static func drawPriority(_ p: Int, in ctx: inout GraphicsContext, s: CGFloat, color: Color, urgent: Color) {
        switch p {
        case 1:
            ctx.fill(Path(roundedRect: CGRect(x: 0, y: 0, width: s, height: s), cornerRadius: s * 0.22), with: .color(urgent))
            var bang = Path()
            bang.move(to: CGPoint(x: s / 2, y: s * 0.24)); bang.addLine(to: CGPoint(x: s / 2, y: s * 0.58))
            ctx.blendMode = .clear
            ctx.stroke(bang, with: .color(.black), style: StrokeStyle(lineWidth: s * 0.14, lineCap: .round))
            ctx.fill(Path(ellipseIn: CGRect(x: s / 2 - s * 0.08, y: s * 0.7, width: s * 0.16, height: s * 0.16)), with: .color(.black))
            ctx.blendMode = .normal
        case 2, 3, 4:
            let filled = 5 - p, bw = s * 0.22, gap = s * 0.17
            for n in 0..<3 {
                let h = s * (0.4 + 0.3 * CGFloat(n))
                let bar = Path(roundedRect: CGRect(x: CGFloat(n) * (bw + gap), y: s - h, width: bw, height: h), cornerRadius: bw * 0.3)
                ctx.fill(bar, with: .color(color.opacity(n < filled ? 1 : 0.25)))
            }
        default:
            for n in 0..<3 {
                var dash = Path()
                let x = s * (0.12 + 0.3 * CGFloat(n))
                dash.move(to: CGPoint(x: x, y: s / 2)); dash.addLine(to: CGPoint(x: x + s * 0.16, y: s / 2))
                ctx.stroke(dash, with: .color(color), style: StrokeStyle(lineWidth: s * 0.12, lineCap: .round))
            }
        }
    }

    /// For menus and pickers, which take only an Image: a template image (the system tints it; faint bars stay faint
    /// through their alpha). Cached per mark.
    @MainActor private static var cache: [String: UIImage] = [:]
    @MainActor static func menuImage(status: String) -> Image { image("s:\(status)") { ctx, s in drawStatus(status, in: &ctx, s: s, color: .black) } }
    @MainActor static func menuImage(priority: Int) -> Image { image("p:\(priority)") { ctx, s in drawPriority(priority, in: &ctx, s: s, color: .black, urgent: .black) } }
    @MainActor private static func image(_ key: String, draw: @escaping (inout GraphicsContext, CGFloat) -> Void) -> Image {
        if let ui = cache[key] { return Image(uiImage: ui) }
        let side: CGFloat = 16
        let renderer = ImageRenderer(content: Canvas { ctx, size in draw(&ctx, size.width) }.frame(width: side, height: side))
        renderer.scale = 3
        let ui = (renderer.uiImage ?? UIImage()).withRenderingMode(.alwaysTemplate)
        cache[key] = ui
        return Image(uiImage: ui)
    }
}

/// A to-do's status mark in its colour.
struct StatusGlyph: View {
    let status: String
    var size: CGFloat = 14
    var body: some View {
        let color = IssueRules.statusColor(status)
        Canvas { ctx, sz in IssueGlyph.drawStatus(status, in: &ctx, s: sz.width, color: color) }
            .frame(width: size, height: size)
            .accessibilityLabel(IssueRules.name(status))
    }
}

/// A to-do's priority mark.
struct PriorityGlyph: View {
    let priority: Int
    var size: CGFloat = 14
    var body: some View {
        Canvas { ctx, sz in IssueGlyph.drawPriority(priority, in: &ctx, s: sz.width, color: Palette.inkMuted, urgent: Palette.danger) }
            .frame(width: size, height: size)
            .accessibilityLabel(tr(IssueRules.priorities[min(max(priority, 0), 4)]))
    }
}
