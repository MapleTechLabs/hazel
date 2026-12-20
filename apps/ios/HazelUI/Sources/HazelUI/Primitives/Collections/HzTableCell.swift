import SwiftUI

// Owned by lane S5. `ts:tableCell`: any content in its column's ink (`px-3 text-fg text-sm
// tabular-nums`), at its column's side (`align`). The row places it: under its column at regular width
// (the row pads and sizes the column), or as a list row's leading line or a labelled value on compact
// (`hzTableCellInList`). A `fill` column truncates to one line, as the web's ellipsis.
struct HzTableCell: View {
    let tree: Tree
    let node: Node
    @Environment(\.hzTable) private var table
    @Environment(\.hzTableCellInList) private var inList
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let style = HazelControlStyles.tableCell.style(sizeClass: sizeClass)
        let column = table?.columns.first { $0.key == node.string("column") }
        let end = column?.end == true && !inList
        let fill = column?.width == "fill"
        HStack(spacing: TableMetrics.space("2")) {
            ChildrenView(tree: tree, node: node)
        }
        .font(style.font(sizeClass))
        .monospacedDigit()
        .foregroundStyle((style.color ?? .token(TesseraTheme.Colors.fg)).color)
        .lineLimit(fill ? 1 : nil)
        .environment(\.hzInRow, true)
        .frame(maxWidth: inList ? nil : .infinity, alignment: end ? .trailing : .leading)
        .multilineTextAlignment(end ? .trailing : .leading)
    }
}
