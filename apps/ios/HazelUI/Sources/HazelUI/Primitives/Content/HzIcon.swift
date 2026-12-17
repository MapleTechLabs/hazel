import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). One of the web's icons in the current ink,
// at the size its container sets (`hzIconSize`), else the icons' own 18pt grid (`HazelIcon`).
// `tint` colours it (a saved view's colour, a `tint-*` token); `dot` draws a round mark half the
// icon's box wide instead of a glyph (`ph2-view-glyph`), in the box an icon gets wherever it is, the
// muted tint when it has none.
struct HzIcon: View {
    let tree: Tree
    let node: Node
    @Environment(\.hzIconSize) private var containerSize

    var body: some View {
        let tint = HzIcon.tint(node[prop: "tint"]?.string)
        if node[prop: "dot"]?.bool ?? false {
            let side = containerSize ?? HazelIcons.naturalSize
            Circle()
                .fill(tint ?? TesseraTheme.Colors.tintMuted.color)
                .frame(width: side / 2, height: side / 2)
                .frame(width: side, height: side)
                .accessibilityHidden(true)
        } else if let tint {
            HazelIcon(name: node[prop: "name"]?.string ?? "").foregroundStyle(tint)
        } else {
            HazelIcon(name: node[prop: "name"]?.string ?? "")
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
