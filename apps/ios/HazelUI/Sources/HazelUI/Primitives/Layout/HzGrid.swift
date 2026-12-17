import SwiftUI

// Owned by lane S1. `ts:grid`: its children in equal columns, a `LazyVGrid` spaced by its `density`
// (the stack's gaps). The tracks are the web renderer's (`content/styles.ts`): one column on the compact
// size class (or `compact`'s two or four); from regular, `2`, `3` or `4` equal columns, `auto` as many 256pt (16rem) tracks as fit,
// and `aside` the main column beside a 320pt (20rem) side one once the grid is wide enough for both
// (the web's `lg`), the side column at its content's height. Each child fills its cell's width.
struct HzGrid: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzInRow) private var inRow
    @State private var width: CGFloat = 0

    /// `auto`'s track (`4 * space-16`) and `aside`'s side column (`5 * space-16`).
    private static var autoTrack: CGFloat { (TesseraTheme.space["16"] ?? 64) * 4 }
    private static var asideTrack: CGFloat { (TesseraTheme.space["16"] ?? 64) * 5 }
    /// The web's `lg` (64rem) less a regular screen's margins: where `aside` gets its second column.
    private static let asideMinWidth: CGFloat = 960

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let options = node.options(["columns", "density", "compact"])
        let style = TesseraTheme.Recipes.grid.style(options: options, sizeClass: sizeClass)
        let columns = options["columns"] ?? "auto"
        let gap = style.gap ?? 0
        LazyVGrid(columns: tracks(columns, compact: options["compact"] ?? "1", sizeClass: sizeClass, gap: gap), alignment: .leading, spacing: style.rowGap ?? 0) {
            ChildrenView(tree: tree, node: node)
                .frame(maxWidth: .infinity, alignment: .topLeading)
        }
        .environment(\.hzInRow, false)
        .hzFillWidth(!inRow)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    private func tracks(_ columns: String, compact: String, sizeClass: TesseraTheme.SizeClass, gap: CGFloat) -> [GridItem] {
        let flexible = GridItem(.flexible(minimum: 0), spacing: gap, alignment: .topLeading)
        guard sizeClass == .regular else { return Array(repeating: flexible, count: Int(compact) ?? 1) }
        switch columns {
        case "2": return Array(repeating: flexible, count: 2)
        case "3": return Array(repeating: flexible, count: 3)
        case "4": return Array(repeating: flexible, count: 4)
        case "aside":
            guard width >= Self.asideMinWidth else { return [flexible] }
            return [flexible, GridItem(.fixed(Self.asideTrack), spacing: gap, alignment: .topLeading)]
        default:
            return [GridItem(.adaptive(minimum: Self.autoTrack), spacing: gap, alignment: .topLeading)]
        }
    }
}
