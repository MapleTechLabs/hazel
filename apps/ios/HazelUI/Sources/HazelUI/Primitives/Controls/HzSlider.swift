import SwiftUI

// Owned by lane S2. `ts:slider`: the recipe's header (label, then the value text) over a system
// `Slider` in the brand tint, which brings the drag, a tap on the track, VoiceOver's adjustable action
// and the system thumb. Controlled: each new value (snapped onto the step grid from `min`, within the
// range, as the web's `snap`) raises `change {value}`, and the thumb follows the Model's `value`.
struct HzSlider: View {
    let tree: Tree
    let node: Node
    /// Bumped per value sent, for the selection tick on a coarse grid.
    @State private var sent = 0
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
        let disabled = node.flag("disabled")
        let s = HazelControlStyles.slider.styles(
            ["header", "label", "value", "fill"], states: disabled ? [.disabled] : [], sizeClass: sizeClass)
        let root = s[""]!, header = s["header"]!
        let min = node.props["min"]?.number ?? 0
        let max = Swift.max(min, node.props["max"]?.number ?? 100)
        let step = node.props["step"]?.number ?? 1
        let value = node.props["value"]?.number ?? 0
        let shown = Swift.min(max, Swift.max(min, value))
        let label = node.string("label") ?? ""
        let valueText = node.string("valueText") ?? Self.format(shown)
        // An empty range draws the thumb at the start and takes no input.
        let range = max > min ? min...max : min...(min + 1)
        let binding = Binding(get: { shown }, set: { next in
            let snapped = Self.snap(next, min: min, max: max, step: step)
            guard snapped != value else { return }
            tree.fire(node.id, "change", ["value": .number(snapped)])
            sent += 1
        })
        let ticks = step > 0 ? (max - min) / step : .infinity

        return VStack(alignment: .leading, spacing: root.rowGap ?? 0) {
            // Read with the slider itself (its label and value), as the web's `aria-hidden` output.
            HStack(spacing: header.gap ?? 0) {
                Text(label).hzText(s["label"]!, sizeClass).frame(maxWidth: .infinity, alignment: .leading)
                Text(valueText).hzText(s["value"]!, sizeClass)
            }
            .accessibilityHidden(true)
            Group {
                if step > 0 {
                    Slider(value: binding, in: range, step: step)
                } else {
                    Slider(value: binding, in: range)
                }
            }
            .tint(s["fill"]!.background?.color ?? TesseraTheme.resolvedColor(TesseraTheme.Colors.primary).color)
            .disabled(disabled || max <= min)
            .accessibilityLabel(label)
            .accessibilityValue(valueText)
            .sensoryFeedback(.selection, trigger: sent) { _, _ in ticks <= 20 }
        }
        .frame(maxWidth: root.fill == true ? .infinity : nil, alignment: .leading)
        .opacity(root.opacity ?? 1)
    }

    /// The web's `snap`: onto the step grid from `min`, within the range, without float noise.
    static func snap(_ value: Double, min: Double, max: Double, step: Double) -> Double {
        let stepped = step > 0 ? min + ((value - min) / step).rounded() * step : value
        let decimals = [step, min].map { n -> Int in
            let text = String(n)
            guard let dot = text.firstIndex(of: "."), !text.contains("e") else { return 0 }
            let fraction = text[text.index(after: dot)...]
            return fraction == "0" ? 0 : fraction.count
        }.max() ?? 0
        let scale = pow(10, Double(decimals))
        return Swift.min(max, Swift.max(min, (stepped * scale).rounded() / scale))
    }

    /// The value as the web prints it (`String(n)`): no trailing `.0` on a whole number.
    static func format(_ value: Double) -> String {
        value == value.rounded() && abs(value) < 1e15 ? String(Int(value)) : String(value)
    }
}
