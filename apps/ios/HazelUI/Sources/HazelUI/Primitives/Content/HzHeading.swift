import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). A page (1), section (2) or group (3) title;
// `size` `large` is a page's subject under a way back.
struct HzHeading: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let style = TesseraTheme.Recipes.heading.style(options: node.options(["level", "size"]), sizeClass: sizeClass)
        HzText.runs(tree, node, sizeClass)
            // The font is measured in fractional points but Text rounds its line
            // box up. Account for the rounded line before adding the outer leading.
            .lineSpacing(style.lineGap(sizeClass))
            .padding(.vertical, max(0, style.lineHeight(sizeClass) - ceil(style.uiFont(sizeClass).lineHeight)) / 2)
            .hzText(style, sizeClass)
            .hzMinContent(tree.text(of: node), style, sizeClass)
            .accessibilityAddTraits(.isHeader)
    }
}
