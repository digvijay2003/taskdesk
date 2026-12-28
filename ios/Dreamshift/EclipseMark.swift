import SwiftUI

// Eclipse Rising on the phone: the real Dreamshift icon (the brand image) wakes up where the app connects to a server,
// then four squircle waves, the icon's own shape, leave it one after the other and fade (the same parts as
// web/EclipseMark.tsx and Android's EclipseMark). The shimmering line of text under it stays (docs/ui.md "Loading and
// motion"). Reduce Motion: the icon alone, nothing moves.

struct EclipseMark: View {
    var size: CGFloat = 72
    /// `false`: the finished icon, no waves (cannot connect).
    var active = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false
    @State private var armed = [false, false, false, false]
    @State private var going = [false, false, false, false]

    private var still: Bool { reduceMotion || !active }

    var body: some View {
        ZStack {
            if !still {
                RoundedRectangle(cornerRadius: size * 0.4, style: .continuous)
                    .fill(Color(uiColor: UIColor(hex: 0xF56E1E)).opacity(0.34)) // design-lint: allow official Dreamshift Corona Orange
                    .frame(width: size * 1.5, height: size * 1.5)
                    .blur(radius: size * 0.2)
                    .opacity(shown ? 1 : 0)
                ForEach(0..<4, id: \.self) { i in
                    RoundedRectangle(cornerRadius: size * 0.225, style: .continuous)
                        .fill(Color(uiColor: UIColor(hex: 0xF56E1E)).opacity(0.07)) // design-lint: allow official Dreamshift Corona Orange
                        .overlay(RoundedRectangle(cornerRadius: size * 0.225, style: .continuous)
                            .stroke(Color(uiColor: UIColor(hex: 0xF56E1E)).opacity(0.8), lineWidth: 2)) // design-lint: allow official Dreamshift Corona Orange
                        .frame(width: size, height: size)
                        .scaleEffect(going[i] ? 2.7 : 1)
                        .opacity(armed[i] ? (going[i] ? 0 : 0.85) : 0)
                }
            }
            Image("brand-dreamshift")
                .resizable()
                .scaledToFit()
                .frame(width: size, height: size)
                .clipShape(RoundedRectangle(cornerRadius: size * 0.225, style: .continuous))
                .opacity(still || shown ? 1 : 0)
                .scaleEffect(still || shown ? 1 : 0.8)
        }
        .frame(width: size, height: size)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(Loading.waitLabel))
        .onAppear {
            guard !still else { return }
            withAnimation(.timingCurve(0.16, 1, 0.3, 1, duration: 1.6)) { shown = true }
            for i in 0..<4 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 2.6 + 0.8 * Double(i)) {
                    armed[i] = true
                    withAnimation(.timingCurve(0.2, 0.6, 0.3, 1, duration: 3.2).repeatForever(autoreverses: false)) { going[i] = true }
                }
            }
        }
    }
}
