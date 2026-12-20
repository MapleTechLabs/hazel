import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). One of the web's icons in the current ink,
// at the size its container sets (`hzIconSize`), else the adaptive standalone size. The paths use an 18-unit grid.
// `tint` colours it (a saved view's colour, a `tint-*` token); `dot` draws a round mark half the
// icon's box wide instead of a glyph (`ph2-view-glyph`), in the box an icon gets wherever it is, the
// muted tint when it has none.
struct HzIcon: View {
    let tree: Tree
    let node: Node
    @Environment(\.hzIconSize) private var containerSize
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let tint = HzIcon.tint(node[prop: "tint"]?.string)
        let compact = TesseraTheme.SizeClass(horizontal) == .compact
        // Slots and controls own the icon's metrics. A glyph without an explicit slot
        // size there keeps its natural grid, including buttons inside headers.
        let parent = node.parent.flatMap(tree.node)
        let standalone = parent == nil || parent?.id == Tree.rootId || parent?.tag == "ts:stack" || parent?.tag == "ts:grid"
        let adaptive = TesseraTheme.space(compact ? "5" : "4")
        let side = containerSize ?? (standalone ? adaptive : HazelIcons.naturalSize)
        if node[prop: "dot"]?.bool ?? false {
            Circle()
                .fill(tint ?? TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_muted).color)
                .frame(width: side / 2, height: side / 2)
                .frame(width: side, height: side)
                .accessibilityHidden(true)
        } else if let tint {
            HazelIcon(name: node[prop: "name"]?.string ?? "", size: side).foregroundStyle(tint)
        } else {
            HazelIcon(name: node[prop: "name"]?.string ?? "", size: side)
        }
    }

    /// A `TabTint` name's colour token.
    static func tint(_ name: String?) -> Color? {
        switch name {
        case "muted": TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_muted).color
        case "gray": TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_gray).color
        case "red": TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_red).color
        case "orange": TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_orange).color
        case "yellow": TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_yellow).color
        case "green": TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_green).color
        case "teal": TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_teal).color
        case "blue": TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_blue).color
        case "purple": TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_purple).color
        case "pink": TesseraTheme.resolvedColor(TesseraTheme.Colors.tint_pink).color
        default: nil
        }
    }
}
