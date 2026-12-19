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
        let adaptive = TesseraTheme.space[compact ? "5" : "4"] ?? (compact ? 20 : 16)
        let side = containerSize ?? (standalone ? adaptive : HazelIcons.naturalSize)
        if node[prop: "dot"]?.bool ?? false {
            Circle()
                .fill(tint ?? TesseraTheme.Colors.tintMuted.color)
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
        case "muted": TesseraTheme.Colors.tintMuted.color
        case "gray": TesseraTheme.Colors.tintGray.color
        case "red": TesseraTheme.Colors.tintRed.color
        case "orange": TesseraTheme.Colors.tintOrange.color
        case "yellow": TesseraTheme.Colors.tintYellow.color
        case "green": TesseraTheme.Colors.tintGreen.color
        case "teal": TesseraTheme.Colors.tintTeal.color
        case "blue": TesseraTheme.Colors.tintBlue.color
        case "purple": TesseraTheme.Colors.tintPurple.color
        case "pink": TesseraTheme.Colors.tintPink.color
        default: nil
        }
    }
}
