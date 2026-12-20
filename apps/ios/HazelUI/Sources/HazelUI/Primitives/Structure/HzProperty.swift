import SwiftUI

// Owned by lane S4 (`docs/hazel-ui.md`, "Phase 2: lanes"). `ts:property`: a label and its value (the
// children), as `web/primitives/structure/property.ts`: `column` is a fixed 7rem label column (so rows
// in a section align) with the description under the label and the value beside them; `justified` is
// a fact row, the label at the start and the value at the end on one baseline.
struct HzProperty: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzInRow) private var inRow

    /// The label column (`grid-cols-[7rem_1fr]`).
    static let labelWidth: CGFloat = 112

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let options = node.options(["style"])
        let part = { (name: String?) in TesseraTheme.Recipes.property.style(part: name, options: options, sizeClass: sizeClass) }
        let root = part(nil)
        let label = node.string("label") ?? ""
        let description = node.string("description") ?? ""
        // The parts take the root's text step and ink where they set none (CSS inherits them).
        let labelStyle = HzBanner.inherit(part("label"), root)
        let valueStyle = HzBanner.inherit(part("value"), root)
        Group {
            if options["style"] == "justified" {
                HStack(alignment: .firstTextBaseline, spacing: root.gap ?? 16) {
                    Text(label).hzParagraph(labelStyle, sizeClass)
                    Spacer(minLength: 0)
                    value(valueStyle, sizeClass)
                        .multilineTextAlignment(.trailing)
                }
            } else {
                HStack(alignment: .center, spacing: root.gap ?? 8) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(label).hzText(labelStyle, sizeClass).lineLimit(labelStyle.lineLimit)
                        if !description.isEmpty {
                            let style = part("description")
                            Text(description).hzParagraph(style, sizeClass).opacity(style.opacity ?? 1)
                        }
                    }
                    .frame(width: Self.labelWidth, alignment: .leading)
                    value(valueStyle, sizeClass)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .frame(minHeight: root.minHeight?.pointsValue, alignment: .leading)
        .hzFillWidth(!inRow)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }

    /// The children in a row, in the value's ink and text step.
    private func value(_ style: TesseraTheme.Style, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        HStack(alignment: style.verticalAlignment(.center), spacing: style.gap ?? 8) {
            ChildrenView(tree: tree, node: node)
        }
        .font(style.font(sizeClass))
        .foregroundStyle(style.color?.color ?? .primary)
        .environment(\.hzInRow, true)
    }
}
