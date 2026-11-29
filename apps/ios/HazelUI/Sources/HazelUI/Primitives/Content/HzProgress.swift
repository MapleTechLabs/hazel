import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). A labelled bar filled to `value` (0 to 1),
// or with `indeterminate` a 40% fill sweeping across (`progressSweep`; at rest under Reduce Motion).
// `style` `spinner` is a wait of unknown length before its label, `inline` the same ring in a line of
// text (its label for assistive technology only); `meter` is a usage against its limit.
struct HzProgress: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzInRow) private var inRow

    var body: some View {
        let sizeClass = HazelTheme.SizeClass(horizontal)
        let recipe = HazelTheme.Recipes.progress
        let look = node[prop: "style"]?.string ?? "bar"
        let part = { (name: String?) in recipe.style(part: name, options: ["style": look], sizeClass: sizeClass) }
        let root = part(nil), labelStyle = part("label")
        let label = node[prop: "label"]?.string ?? ""
        let indeterminate = node[prop: "indeterminate"]?.bool == true
        let value = node[prop: "value"]?.number ?? 0
        let spinning = look == "spinner" || look == "inline"
        // What assistive technology hears: a bar's share of the whole, as the web clamps it; a meter may
        // pass 100%, but stays a number an `Int` holds.
        let percent = Int((min(look == "meter" ? 100 : 1, max(0, value)) * 100).rounded())
        Group {
            if spinning {
                HStack(alignment: .center, spacing: root.gap ?? 0) {
                    // The page's ink when the root sets none, as the web's spinner takes `currentColor`
                    // there (the label's muted ink is the label's alone).
                    Spinner(side: part("spinner").size ?? 16, ink: (root.color ?? HazelTheme.Colors.fg).color)
                    if !label.isEmpty, look == "spinner" { Text(label).hzText(labelStyle, sizeClass) }
                }
            } else {
                VStack(alignment: .leading, spacing: root.rowGap ?? 0) {
                    // A meter is named for assistive technology only: the words beside it say it.
                    if !label.isEmpty, look != "meter" { Text(label).hzParagraph(labelStyle, sizeClass) }
                    bar(track: part("track"), fill: part("fill"), value: value, indeterminate: indeterminate, meter: look == "meter")
                }
                // A meter is at least its recipe's width, and just that in a row; a bar there grows
                // like a spacer.
                .frame(minWidth: root.minWidth)
                .frame(width: inRow && root.fill != true ? root.minWidth : nil)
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
        track: HazelTheme.Style, fill: HazelTheme.Style, value: Double, indeterminate: Bool, meter: Bool
    ) -> some View {
        // The web renderer's tones for a meter at its limit and past 120% of it.
        let tone = !meter || value < 1 ? fill.background
            : (value >= 1.2 ? HazelTheme.Colors.chartChurn : HazelTheme.Colors.chartContraction)
        return GeometryReader { proxy in
            let fraction = indeterminate ? 0.4 : min(1, max(0, value))
            Capsule()
                .fill(tone?.color ?? .clear)
                .frame(width: proxy.size.width * fraction, height: fill.minHeight ?? 6)
                .hzLoop("progress", part: "fill", running: indeterminate)
        }
        .frame(height: track.minHeight ?? 6)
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
