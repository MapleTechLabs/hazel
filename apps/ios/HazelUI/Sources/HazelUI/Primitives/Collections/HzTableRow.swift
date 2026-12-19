import SwiftUI
import UIKit

// Owned by lane S5. `ts:tableRow`: one row of its table (`HzTable` hands it the columns through
// `hzTable`). States from the recipe: `selected` the tint, `current` (the keyboard row) and `footer` a
// wash, `disabled` half opacity; a `group` row is a heading band spanning the columns (`title`).
//
// A press on the row raises `press`; its check raises `select {selected}` with the next value. The
// `actions` slot shows always (iOS has no hover, as `ts:item`'s): in a trailing column at regular
// width, at the end of the leading line in a list row. The row's cells are one accessibility element
// (a button when it presses, with Select or Deselect as an action); the check and the actions stay
// their own elements.
struct HzTableRow: View {
    let tree: Tree
    let node: Node
    @Environment(\.hzTable) private var table
    @Environment(\.hzTableRowIndex) private var index
    @Environment(\.horizontalSizeClass) private var horizontal
    @State private var hovering = false
    /// The actions' width in a list row, which the leading line leaves free.
    @State private var actionsWidth: CGFloat = 0

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let layout = table ?? TableLayout(columns: [], selectable: false, list: sizeClass == .compact)
        let group = node.flag("group"), footer = node.flag("footer"), disabled = node.flag("disabled")
        let flags = Set(["current", "footer"].filter { node.flag($0) })
        let states = rowStates(group: group)
        let recipe = TesseraTheme.Recipes.tableRow
        let root = recipe.style(flags: flags, states: states, sizeClass: sizeClass)

        Group {
            if group {
                heading(recipe.style(part: "heading", sizeClass: sizeClass), sizeClass)
            } else if layout.list {
                listRow(layout, sizeClass)
            } else {
                columnRow(layout, footer: footer, sizeClass)
            }
        }
        .background(group ? .clear : (root.background ?? TesseraTheme.Colors.clear).color)
        .opacity(root.opacity ?? 1)
        .overlay(alignment: .top) {
            // `tr+tr>td`: a hairline between rows, the footer's too.
            if index > 0 { Rectangle().fill(TesseraTheme.Colors.border.color).frame(height: 1) }
        }
        .onHover { hovering = $0 }
        .disabled(disabled)
        .accessibilityElement(children: .contain)
        .id(node.id)
    }

    /// The recipe's states: `selected`, `disabled`, and `hover` under a pointer on a row that presses.
    private func rowStates(group: Bool) -> Set<TesseraTheme.State> {
        var states: Set<TesseraTheme.State> = []
        if node.flag("selected") { states.insert(.selected) }
        if node.flag("disabled") { states.insert(.disabled) }
        if hovering && pressable && !group { states.insert(.hover) }
        return states
    }

    private var pressable: Bool { tree.handles(node.id, "press") && !node.flag("group") && !node.flag("footer") }

    private var choosable: Bool { !node.flag("group") && !node.flag("footer") }

    /// The cells' element: a press when the row presses, Select or Deselect when it can be chosen.
    private func rowLabel(_ layout: TableLayout) -> RowLabel {
        let press: (() -> Void)? = pressable ? { self.press() } : nil
        let select: (() -> Void)? = layout.selectable && choosable ? { self.select() } : nil
        return RowLabel(press: press, select: select, selected: node.flag("selected"))
    }

    private func press() {
        guard pressable, !node.flag("disabled") else { return }
        UISelectionFeedbackGenerator().selectionChanged()
        tree.fire(node.id, "press")
    }

    private func select() {
        guard !node.flag("disabled") else { return }
        tree.fire(node.id, "select", ["selected": .bool(!node.flag("selected"))])
    }

    /// The cells under their columns, as the layout orders them (`tableCell.column`, else position).
    private func cells(_ layout: TableLayout) -> [(column: TableColumn, cell: Node)] {
        tree.content(of: node).enumerated().compactMap { index, cell in
            guard let column = layout.column(cell[prop: "column"]?.string, at: index) else { return nil }
            return (column, cell)
        }
    }

    // MARK: group

    private func heading(_ style: TesseraTheme.Style, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        Text(node.string("title") ?? "")
            .lineLimit(1)
            .hzText(style, sizeClass)
            .frame(maxWidth: .infinity, alignment: .leading)
            .hzBox(style)
            .accessibilityAddTraits(.isHeader)
    }

    // MARK: regular width

    private func columnRow(_ layout: TableLayout, footer: Bool, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        let placed = cells(layout)
        // Found once by the table (`TableLayout.hasActions`); a row outside one goes by its own.
        let tableHasActions = layout.hasActions || tree.slot("actions", of: node) != nil
        return HStack(spacing: 0) {
            if layout.selectable {
                Group {
                    if choosable { check(sizeClass).padding(.leading, TableMetrics.space("4")) } else { Color.clear.frame(height: 0) }
                }
                .frame(width: TableMetrics.selectWidth, alignment: .leading)
            }
            HStack(spacing: 0) {
                ForEach(layout.columns, id: \.key) { column in
                    columnCell(column, placed.first { $0.column.key == column.key }?.cell, layout)
                }
            }
            .frame(minHeight: footer ? TableMetrics.footerHeight : TableMetrics.rowHeight)
            .modifier(rowLabel(layout))
            if tableHasActions {
                HStack(spacing: TesseraTheme.Recipes.tableRow.style(part: "actions", sizeClass: sizeClass).gap ?? 0) {
                    SlotView(tree: tree, node: node, name: "actions")
                }
                .padding(.trailing, TableMetrics.space("2"))
                .frame(minWidth: TableMetrics.actionsWidth, alignment: .trailing)
                .environment(\.hzInRow, true)
            }
        }
    }

    @ViewBuilder private func columnCell(_ column: TableColumn, _ cell: Node?, _ layout: TableLayout) -> some View {
        Group {
            if let cell { NodeView(tree: tree, node: cell) } else { Color.clear.frame(height: 0) }
        }
        .padding(layout.padding(column))
        .tableColumnFrame(layout.width(column), end: column.end)
    }

    // MARK: compact

    /// A list row: the leading column's cell (and the actions) on the first line, each other column a
    /// labelled line under it; an empty cell draws no line.
    private var isBand: Bool { node.parent.flatMap(tree.node)?.string("frame") == "band" }

    private func listRow(_ layout: TableLayout, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        let placed = cells(layout)
        let primary = placed.first { $0.column.key == layout.primary?.key } ?? placed.first
        let others = placed.filter { $0.cell.id != primary?.cell.id && !tree.content(of: $0.cell).isEmpty }
        let label = TesseraTheme.Recipes.table.style(part: "headCell", sizeClass: sizeClass)
        let footer = node.flag("footer")
        return HStack(alignment: .top, spacing: TableMetrics.space("3")) {
            if layout.selectable {
                // The footer keeps the check's column so its cells line up with the rows'.
                listCheck(sizeClass)
            }
            // The actions sit at the end of the leading line; the labelled lines run under them.
            ZStack(alignment: .topTrailing) {
                VStack(alignment: .leading, spacing: TableMetrics.space("1.5")) {
                    if let primary {
                        NodeView(tree: tree, node: primary.cell)
                            .environment(\.hzTableCellInList, true)
                            .padding(.trailing, actionsWidth > 0 ? actionsWidth + TableMetrics.space("2") : 0)
                            .frame(maxWidth: .infinity, minHeight: TableMetrics.space("6"), alignment: .leading)
                    }
                    ForEach(others, id: \.cell.id) { other in
                        labelledLine(other.column, other.cell, label, sizeClass)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(rowLabel(layout))
                if tree.slot("actions", of: node) != nil {
                    HStack(spacing: TesseraTheme.Recipes.tableRow.style(part: "actions", sizeClass: sizeClass).gap ?? 0) {
                        SlotView(tree: tree, node: node, name: "actions")
                    }
                    .environment(\.hzInRow, true)
                    .frame(height: TableMetrics.space("6"))
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { actionsWidth = $0 }
                }
            }
        }
        .padding(.horizontal, TableMetrics.space("4"))
        // An unframed band already has separators. Keep the compact spacing
        // between its labelled rows and retain the standard minimum target.
        .padding(.vertical, TableMetrics.space(footer ? "2.5" : (isBand ? "2" : "3")))
        .frame(minHeight: footer ? TableMetrics.footerHeight : TableMetrics.rowHeight)
    }

    /// The list row's check, in the box's column (the footer keeps the column so its cells line up).
    private func listCheck(_ sizeClass: TesseraTheme.SizeClass) -> some View {
        let box = TesseraTheme.Recipes.toggle.style(part: "box", options: ["style": "checkbox"], sizeClass: sizeClass)
        let inset: CGFloat = TableMetrics.space("2.5")
        return Group {
            if choosable { check(sizeClass) } else { Color.clear }
        }
        .frame(width: box.size ?? 18)
        .frame(maxHeight: TableMetrics.target)
        .padding(.vertical, -inset)
    }

    /// A column after the leading one: its label, then its cell at the line's end.
    private func labelledLine(
        _ column: TableColumn, _ cell: Node, _ label: TesseraTheme.Style, _ sizeClass: TesseraTheme.SizeClass
    ) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: TableMetrics.space("3")) {
            Text(column.label).lineLimit(1).hzText(label, sizeClass)
            Spacer(minLength: 0)
            NodeView(tree: tree, node: cell).environment(\.hzTableCellInList, true)
        }
    }

    private func check(_ sizeClass: TesseraTheme.SizeClass) -> some View {
        let selected = node.flag("selected")
        let name = node.string("title") ?? primaryText ?? "row"
        return TableCheck(value: selected ? .on : .off, label: "Select \(name)", sizeClass: sizeClass, action: select)
    }

    /// The leading cell's text, for the check's label ("Select Acme").
    private var primaryText: String? {
        guard let table, let primary = table.primary else { return nil }
        let cell = tree.content(of: node).first { $0[prop: "column"]?.string == primary.key } ?? tree.content(of: node).first
        let text = cell.map { tree.text(of: $0) }?.trimmingCharacters(in: .whitespaces)
        return text?.isEmpty == false ? text : nil
    }
}

/// The row's cells as one element: a press (a tap, or VoiceOver's activate) and, in a selectable table,
/// a Select or Deselect action; the selected trait from `selected`.
private struct RowLabel: ViewModifier {
    let press: (() -> Void)?
    let select: (() -> Void)?
    let selected: Bool

    func body(content: Content) -> some View {
        var traits: AccessibilityTraits = []
        if press != nil { traits.formUnion(.isButton) }
        if selected { traits.formUnion(.isSelected) }
        return content
            .contentShape(Rectangle())
            .onTapGesture { press?() }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(traits)
            .accessibilityAction { press?() }
            .modifier(SelectAction(select: select, selected: selected))
    }
}

private struct SelectAction: ViewModifier {
    let select: (() -> Void)?
    let selected: Bool

    func body(content: Content) -> some View {
        if let select {
            content.accessibilityAction(named: selected ? "Deselect" : "Select") { select() }
        } else {
            content
        }
    }
}
