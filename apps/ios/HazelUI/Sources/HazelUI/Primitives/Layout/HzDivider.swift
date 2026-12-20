import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). A hairline across its container; with a
// `label` (`p4-divider-label`, sign-in's `or`) the label between two hairlines that share the row.
struct HzDivider: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let recipe = TesseraTheme.Recipes.divider
        let label = node[prop: "label"]?.string ?? ""
        if label.isEmpty {
            let style = recipe.style(sizeClass: sizeClass)
            Rectangle()
                .fill(style.background?.color ?? .clear)
                .frame(height: style.minHeight?.pointsValue ?? 1)
                .frame(maxWidth: style.fill == true ? .infinity : nil)
                .accessibilityHidden(true)
        } else {
            let root = recipe.style(flags: ["labelled"], sizeClass: sizeClass)
            let line = recipe.style(part: "lineStart", flags: ["labelled"], sizeClass: sizeClass)
            HStack(alignment: .center, spacing: root.gap ?? 0) {
                rule(line)
                Text(label)
                    .lineLimit(1)
                    .fixedSize()
                    .hzText(recipe.style(part: "label", flags: ["labelled"], sizeClass: sizeClass), sizeClass)
                rule(line)
            }
            .frame(maxWidth: root.fill == true ? .infinity : nil)
        }
    }

    private func rule(_ style: TesseraTheme.Style) -> some View {
        Rectangle()
            .fill(style.divider?.color ?? .clear)
            .frame(height: 1)
            .frame(maxWidth: .infinity)
            .accessibilityHidden(true)
    }
}
