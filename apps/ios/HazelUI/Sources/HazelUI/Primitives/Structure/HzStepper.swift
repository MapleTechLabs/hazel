import SwiftUI

// Owned by lane S4. `ts:stepper`: where a wizard is, not a number control: the label ("Step 2 of 6",
// hidden when empty) over a track of one segment per step, the steps up to `current` (1-based) in the
// brand colour as the web renderer's `data-done`. One progress element to VoiceOver, the label its value.
struct HzStepper: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
        let s = HazelControlStyles.stepper.styles(["label", "track", "step"], sizeClass: sizeClass)
        let root = s[""]!, track = s["track"]!, step = s["step"]!
        let steps = Self.count(node.props["steps"])
        let at = min(Self.count(node.props["current"]), steps)
        let label = node.string("label") ?? ""

        return VStack(alignment: .leading, spacing: root.rowGap ?? 0) {
            if !label.isEmpty { Text(label).hzText(s["label"]!, sizeClass) }
            HStack(spacing: track.gap ?? 0) {
                ForEach(0..<steps, id: \.self) { index in
                    step.shape
                        .fill((index < at ? .token(TesseraTheme.Colors.primary) : step.background ?? .token(TesseraTheme.Colors.secondary)).color)
                        .frame(idealWidth: label.isEmpty ? nil : 0, maxWidth: .infinity)
                        .frame(height: step.minHeight?.pointsValue ?? 4)
                }
            }
            .frame(maxWidth: track.fill == true ? .infinity : nil)
            .animation(controlAnimation(step, reduceMotion: reduceMotion), value: at)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityRepresentation {
            ProgressView(value: Double(max(at, 1)), total: Double(max(steps, 1))) { Text(label) }
        }
        .accessibilityValue(label.isEmpty ? "Step \(max(at, 1)) of \(max(steps, 1))" : label)
    }

    /// A whole, non-negative count (`countOf` on the web); anything else is 0.
    static func count(_ value: JSONValue?) -> Int {
        guard let n = value?.number, n.isFinite else { return 0 }
        return max(0, Int(n.rounded(.down)))
    }
}
