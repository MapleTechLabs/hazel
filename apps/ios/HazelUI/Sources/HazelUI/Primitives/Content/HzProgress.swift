import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). A labelled bar filled to `value` (0 to 1),
// or with `indeterminate` a 40% fill sweeping across (`progressSweep`; at rest under Reduce Motion).
// `style` `spinner` is a wait of unknown length centred over its label, `inline` the same ring in a line of
// text (its label for assistive technology only); `meter` is a usage against its limit.
struct HzProgress: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzInRow) private var inRow

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let recipe = HazelControlStyles.progress
        let look = node[prop: "appearance"]?.string ?? "bar"
        let part = { (name: String?) in recipe.style(part: name, options: ["appearance": look], sizeClass: sizeClass) }
        let root = part(nil), labelStyle = part("label")
        let label = node[prop: "label"]?.string ?? ""
        let indeterminate = node[prop: "indeterminate"]?.bool == true
        let value = node[prop: "value"]?.number ?? 0
        let spinning = look == "spinner" || look == "inline"
        // What assistive technology hears: a bar's share of the whole, as the web clamps it; a meter may
        // pass 100%, but stays a number an `Int` holds.
        let percent = Int((min(look == "meter" ? 100 : 1, max(0, value)) * 100).rounded())
        Group {
            if look == "spinner" {
                // A wait standing in for what fills its space: the ring centred over a quiet caption,
                // fading in after a beat (`recipe.motion` enter) so a quick load shows nothing.
                VStack(alignment: .center, spacing: root.rowGap ?? 0) {
                    WaveGrid(side: part("spinner").size ?? 24, ink: TesseraTheme.resolvedColor(TesseraTheme.Colors.fg).color)
                    if !label.isEmpty { Text(label).hzText(labelStyle, sizeClass).multilineTextAlignment(.center) }
                }
                .padding(.vertical, root.paddingY ?? 0)
                .frame(maxWidth: .infinity)
                .hzEnter("progress", sizeClass: sizeClass)
            } else if spinning {
                // The page's ink when the root sets none, as the web's spinner takes `currentColor` there.
                Spinner(side: part("spinner").size ?? 16, ink: (root.color ?? .token(TesseraTheme.Colors.fg)).color)
            } else {
                VStack(alignment: .leading, spacing: root.rowGap ?? 0) {
                    // A meter is named for assistive technology only: the words beside it say it.
                    if !label.isEmpty, look != "meter" { Text(label).hzParagraph(labelStyle, sizeClass) }
                    bar(track: part("track"), fill: part("fill"), value: value, indeterminate: indeterminate, meter: look == "meter")
                }
                // A meter is at least its recipe's width, and just that in a row; a bar there grows
                // like a spacer.
                .frame(minWidth: root.minWidth?.pointsValue)
                .frame(width: inRow && root.fill != true ? root.minWidth?.pointsValue : nil)
                .hzFillWidth(!inRow || root.fill == true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(spinning || indeterminate ? "" : "\(percent)%")
        .accessibilityAddTraits(spinning ? .updatesFrequently : [])
        // An unnamed inline ring is decoration beside the words that say it.
        .accessibilityHidden(look == "inline" && label.isEmpty)
    }

    private func bar(
        track: HazelStyle, fill: HazelStyle, value: Double, indeterminate: Bool, meter: Bool
    ) -> some View {
        // The web renderer's tones for a meter at its limit and past 120% of it.
        let tone: HazelColor? = !meter || value < 1 ? fill.background
            : (value >= 1.2 ? .token(TesseraTheme.Colors.chart_churn) : .token(TesseraTheme.Colors.chart_contraction))
        return GeometryReader { proxy in
            let fraction = indeterminate ? 0.4 : min(1, max(0, value))
            Capsule()
                .fill(tone?.color ?? .clear)
                .frame(width: proxy.size.width * fraction, height: fill.minHeight?.pointsValue ?? 6)
                .hzLoop("progress", part: "fill", running: indeterminate)
        }
        .frame(height: track.minHeight?.pointsValue ?? 6)
        .background(Capsule().fill(track.background?.color ?? .clear))
        .clipShape(Capsule())
    }
}

/// The system's activity ring at the recipe's `spinner` size, in the given ink.
private struct Spinner: View {
    let side: CGFloat
    let ink: Color

    var body: some View {
        // The system ring at its own size is 20pt across; scaled, it fills the recipe's box. (The
        // `small` control size draws it at about 14pt, which undershot the box by a third.)
        ProgressView()
            .tint(ink)
            .scaleEffect(side / Self.systemSide)
            .frame(width: side, height: side)
            .accessibilityHidden(true)
    }

    /// `UIActivityIndicatorView`'s medium style, which a `ProgressView` draws by default.
    private static let systemSide: CGFloat = 20
}

/// The page-level wait, as the web's `overlays/wave.ts`: a 3×3 grid of dots a wave crosses from the
/// top-left corner to the bottom-right, one diagonal 110ms after the last, over a 1.4s loop. Under
/// Reduce Motion it breathes at 3s. Where motion is off (snapshots) it holds one frame of the loop,
/// as the button's spinner does, so every run draws the same pixels.
private struct WaveGrid: View {
    let side: CGFloat
    let ink: Color
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let period = reduceMotion ? 3.0 : 1.4
        let dot = side / (3 + 2 * 0.18)
        let gap = dot * 0.18
        let still = !HazelMotion.enabled
        TimelineView(.animation(paused: still)) { context in
            // Held: the wave a fifth of the way into its loop, crossing the grid's first diagonals.
            let now = still ? period * 0.2 : context.date.timeIntervalSinceReferenceDate
            VStack(spacing: gap) {
                ForEach(0..<3, id: \.self) { row in
                    HStack(spacing: gap) {
                        ForEach(0..<3, id: \.self) { column in
                            let level = Self.level(phase: (now - Double(row + column) * 0.11) / period)
                            Circle()
                                .fill(ink)
                                .frame(width: dot, height: dot)
                                .scaleEffect(0.72 + 0.28 * level)
                                .opacity(0.16 + 0.74 * level)
                        }
                    }
                }
            }
        }
        .frame(width: side, height: side)
        .accessibilityHidden(true)
    }

    /// The web keyframes' brightness (0 to 1) at a point of the loop: up by 35%, down by 70%, then rest.
    private static func level(phase: Double) -> Double {
        let t = phase - phase.rounded(.down)
        let ease = { (x: Double) in x < 0.5 ? 4 * x * x * x : 1 - pow(-2 * x + 2, 3) / 2 }
        if t < 0.35 { return ease(t / 0.35) }
        if t < 0.7 { return 1 - ease((t - 0.35) / 0.35) }
        return 0
    }
}
