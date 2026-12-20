import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). A short label in a tone, style and size.
// `regularOnly` (`p5-adaptive`): not drawn at the compact size class.
struct HzBadge: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let options = node.options(["tone", "appearance", "size"])
        let flags: Set<String> = node[prop: "pill"]?.bool == true ? ["pill"] : []
        let style = HazelControlStyles.badge.style(options: options, flags: flags, sizeClass: sizeClass)
        if !node.adaptiveHidden(sizeClass) {
            Text(node[prop: "label"]?.string ?? "")
                .lineLimit(1)
                .fixedSize()
                .hzText(style, sizeClass)
                .hzBox(style)
                .hzBorder(style)
        }
    }
}
