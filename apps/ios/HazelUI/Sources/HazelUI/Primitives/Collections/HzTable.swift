import SwiftUI
import UIKit

// Owned by lane S5. `ts:table`: the data table (`ui/data-table.ts`). The screen sorts, slices and selects;
// the table marks the sorted head, draws skeleton rows while `loading`, and with `selectable` a check
// per row and one for every row (`selectAll`). It lays its rows out two ways:
//
// - Regular width: today's columns. A head of column labels (a sortable one is a button with its
//   chevron well), the select column, then each `tableRow` as a line of cells at its column's width
//   (`narrow` 96, `regular` 128, `wide` 176, `fill` the rest; `auto` shares the rest, or takes
//   `regular` beside a fill column) with hairlines between rows.
// - Compact width (a phone): the spec's "a row is a list row of its cells". The fill (else the first)
//   column's cell leads the row and each other column is a labelled line under it (`tableCell.column`
//   names it); `optional` columns are dropped, as the web's `max-lg:hidden`. The head becomes a bar
//   with "Select all" and a system menu for the sort.
//
// The rows and cells are their own views (`HzTableRow`, `HzTableCell`); this view hands them the
// columns through `hzTable`. `scrollTo` scrolls the screen's scroll view to an edge or a keyed row.
struct HzTable: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzScrollProxy) private var scrollProxy

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let layout = TableLayout(node, tree: tree, sizeClass: sizeClass)
        let options = node.options(["frame", "rowActions"])
        let root = HazelControlStyles.table.style(options: options, sizeClass: sizeClass)
        let frame = options["frame"] ?? "none"
        let loading = node.flag("loading")
        let rows = tree.content(of: node)
        let sticky = node.flag("stickyHeader")

        Group {
            // A sticky head pins over the screen's scroll view (a lazy stack's section header); an
            // ordinary table is a plain column, sized by its rows.
            if sticky {
                LazyVStack(alignment: .leading, spacing: 0, pinnedViews: [.sectionHeaders]) {
                    Section { rowsView(rows, layout: layout, loading: loading, sizeClass: sizeClass) } header: {
                        TableHead(tree: tree, node: node, layout: layout, sizeClass: sizeClass)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    TableHead(tree: tree, node: node, layout: layout, sizeClass: sizeClass)
                    rowsView(rows, layout: layout, loading: loading, sizeClass: sizeClass)
                }
            }
        }
        .environment(\.hzTable, layout)
        .environment(\.hzInRow, false)
        .frame(maxWidth: .infinity, alignment: .leading)
        .clipShape(RoundedRectangle(cornerRadius: frame == "card" ? root.radius ?? 0 : 0, style: .continuous))
        .hzBorder(root)
        .overlay {
            // `band`: only the hairlines above and below (`rounded-none border-x-0`).
            if frame == "band" {
                VStack(spacing: 0) {
                    Rectangle().fill(TesseraTheme.resolvedColor(TesseraTheme.Colors.border).color).frame(height: 1)
                    Spacer(minLength: 0)
                    Rectangle().fill(TesseraTheme.resolvedColor(TesseraTheme.Colors.border).color).frame(height: 1)
                }
                .allowsHitTesting(false)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(node.string("label") ?? "")
        .accessibilityValue(loading ? "Loading" : "")
        .hazelCommands(tree, node) { name, args in
            guard name == .scrollTo else { throw CommandError("ts:table does not handle \(name.rawValue)") }
            guard let scrollProxy else { throw CommandError("ts:table is not inside a screen's scroll view") }
            let rows = tree.content(of: node)
            let motion: Animation? = UIAccessibility.isReduceMotionEnabled ? nil : .easeOut(duration: TesseraTheme.durationSeconds("normal"))
            if let key = args.object?["key"]?.string {
                guard rows.contains(where: { $0[prop: "key"]?.string == key }) else { throw CommandError("ts:table has no row \(key)") }
                withAnimation(motion) { scrollProxy.scrollTo(RowKey(key), anchor: .center) }
            } else {
                let end = args.object?["to"]?.string == "end"
                guard let row = end ? rows.last : rows.first else { return .null }
                withAnimation(motion) { scrollProxy.scrollTo(row.id, anchor: end ? .bottom : .top) }
            }
            return .null
        }
    }

    @ViewBuilder private func rowsView(
        _ rows: [Node], layout: TableLayout, loading: Bool, sizeClass: TesseraTheme.SizeClass
    ) -> some View {
        if loading {
            TableSkeleton(layout: layout, count: Self.skeletonRows(node), sizeClass: sizeClass)
        } else {
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                NodeView(tree: tree, node: row).environment(\.hzTableRowIndex, index)
            }
        }
    }

    /// `loadingRows`, or the renderer's 6 (as the web's and the list's).
    static func skeletonRows(_ node: Node) -> Int {
        let count = Int(node[prop: "loadingRows"]?.number ?? 0)
        return count > 0 ? count : 6
    }
}

// MARK: - columns

/// One `TableColumn` (`content.ts`).
struct TableColumn: Decodable, Equatable {
    var key: String
    var label: String
    var align: String?
    var sortable: Bool?
    var width: String?
    var optional: Bool?

    var end: Bool { align == "end" }
}

/// What the table hands its rows and cells: the columns it shows, and how it lays them out.
struct TableLayout: Equatable {
    /// The shown columns: all of them at regular width, the non-`optional` ones on compact.
    var columns: [TableColumn]
    /// Every column, shown or not: a keyless cell takes the column at its position among these, so
    /// hiding an `optional` one on compact never shifts the cells after it.
    var all: [TableColumn]
    var selectable: Bool
    /// Some row has actions: they take a trailing column at regular width (found once per table).
    var hasActions: Bool
    /// Compact: each row is a list row of its cells, not a line of columns.
    var list: Bool
    var rowActions: String
    var sort: (column: String, ascending: Bool)?

    init(columns: [TableColumn], all: [TableColumn]? = nil, selectable: Bool, list: Bool,
         hasActions: Bool = false, rowActions: String = "lastCell", sort: (column: String, ascending: Bool)? = nil) {
        self.columns = columns
        self.all = all ?? columns
        self.selectable = selectable
        self.hasActions = hasActions
        self.list = list
        self.rowActions = rowActions
        self.sort = sort
    }

    @MainActor init(_ node: Node, tree: Tree, sizeClass: TesseraTheme.SizeClass) {
        let all = (try? node[prop: "columns"]?.decode([TableColumn].self)) ?? []
        let list = sizeClass == .compact
        let sort = node[prop: "sort"]?.object.flatMap { object -> (String, Bool)? in
            guard let column = object["column"]?.string else { return nil }
            return (column, object["direction"]?.string == "ascending")
        }
        let hasActions = tree.content(of: node).contains { tree.slot("actions", of: $0) != nil }
        self.init(columns: list ? all.filter { $0.optional != true } : all, all: all, selectable: node.flag("selectable"),
                  list: list, hasActions: hasActions, rowActions: node[prop: "rowActions"]?.string ?? "lastCell", sort: sort)
    }

    static func == (a: TableLayout, b: TableLayout) -> Bool {
        a.columns == b.columns && a.all == b.all && a.hasActions == b.hasActions && a.selectable == b.selectable && a.list == b.list && a.rowActions == b.rowActions
            && a.sort?.column == b.sort?.column && a.sort?.ascending == b.sort?.ascending
    }

    /// The column a cell names (`tableCell.column`), else the one at its position among every
    /// column; nil when that column is hidden here (an `optional` one on compact).
    func column(_ key: String?, at index: Int) -> TableColumn? {
        let named = key.map { key in all.first { $0.key == key } } ?? (index < all.count ? all[index] : nil)
        guard let named else { return nil }
        return columns.first { $0.key == named.key }
    }

    /// The list row's leading column: the `fill` one, else the first.
    var primary: TableColumn? { columns.first { $0.width == "fill" } ?? columns.first }

    var hasFill: Bool { columns.contains { $0.width == "fill" } }

    /// A column's width at regular width; nil takes a share of the rest (`fill`, `auto` alone).
    func width(_ column: TableColumn) -> CGFloat? {
        switch column.width ?? "auto" {
        case "narrow": TableMetrics.space("24")
        case "regular": TableMetrics.space("8") * 4
        case "wide": TableMetrics.space("11") * 4
        case "fill": nil
        // Beside a fill column the web sizes the others to their content; a fixed track keeps the
        // rows' columns in line without measuring every row.
        default: hasFill ? TableMetrics.space("8") * 4 : nil
        }
    }

    /// The cell padding at a column's position: `px-3`, with `pl-4` on the first data column when no
    /// select column precedes it and `pr-4` on the last.
    func padding(_ column: TableColumn) -> EdgeInsets {
        let x = TableMetrics.space("3"), edge = TableMetrics.space("4")
        let first = !selectable && columns.first?.key == column.key
        let last = columns.last?.key == column.key
        return EdgeInsets(top: 0, leading: first ? edge : x, bottom: 0, trailing: last ? edge : x)
    }
}

extension EnvironmentValues {
    /// The table a row or cell is drawn in (nil outside one).
    @Entry var hzTable: TableLayout? = nil
    /// A row's position among its table's rows (hairlines go between rows, not above the first).
    @Entry var hzTableRowIndex: Int = 0
    /// Set by a row on a cell drawn as a labelled line of a list row (compact): no column box.
    @Entry var hzTableCellInList: Bool = false
}

enum TableMetrics {
    static func space(_ step: String) -> CGFloat { TesseraTheme.space(step) }
    /// Row heights: `h-13` body rows, `h-11` the footer, `h-9` the head.
    static var rowHeight: CGFloat { space("1") * 13 }
    static var footerHeight: CGFloat { space("11") }
    static var headHeight: CGFloat { space("9") }
    /// The select column (`w-10`).
    static var selectWidth: CGFloat { space("10") }
    /// The smallest touch target (`docs/ios-native.md`).
    static let target: CGFloat = 44
    /// The trailing column a row's actions take (a 44pt target and its 8pt end gutter), in the head too.
    static var actionsWidth: CGFloat { target + space("2") }
}

// MARK: - head

/// The head: column labels over a hairline at regular width; a bar with "Select all" and the sort
/// menu on compact (only when there is either).
private struct TableHead: View {
    let tree: Tree
    let node: Node
    let layout: TableLayout
    let sizeClass: TesseraTheme.SizeClass

    var body: some View {
        let recipe = HazelControlStyles.table
        let head = recipe.style(part: "headCell", sizeClass: sizeClass)
        let sortable = layout.columns.filter { $0.sortable == true }
        Group {
            if layout.list {
                if layout.selectable || !sortable.isEmpty {
                    HStack(spacing: TableMetrics.space("2")) {
                        if layout.selectable { selectAll(labelled: true, head) }
                        Spacer(minLength: 0)
                        if !sortable.isEmpty { sortMenu(sortable, head) }
                    }
                    .padding(.horizontal, TableMetrics.space("4"))
                    .frame(minHeight: TableMetrics.target)
                    .overlay(alignment: .bottom) { hairline(head) }
                }
            } else {
                HStack(spacing: 0) {
                    if layout.selectable {
                        selectAll(labelled: false, head)
                            .frame(width: TableMetrics.selectWidth, alignment: .leading)
                    }
                    ForEach(layout.columns, id: \.key) { column in
                        headCell(column, head)
                            .padding(layout.padding(column))
                            .tableColumnFrame(layout.width(column), end: column.end)
                    }
                    if layout.hasActions { Color.clear.frame(width: TableMetrics.actionsWidth) }
                }
                .frame(minHeight: TableMetrics.headHeight)
                .overlay(alignment: .bottom) { hairline(head) }
            }
        }
        // A sticky head covers the rows scrolling under it.
        .background(node.flag("stickyHeader") ? TesseraTheme.resolvedColor(TesseraTheme.Colors.bg).color : .clear)
    }


    private func hairline(_ head: HazelStyle) -> some View {
        Rectangle().fill((head.divider ?? .token(TesseraTheme.Colors.border)).color).frame(height: 1)
    }

    /// The select-all check: on when every choosable row is selected, mixed when some are.
    private func selectAll(labelled: Bool, _ head: HazelStyle) -> some View {
        let rows = tree.content(of: node).filter { !$0.flag("groupHeader") && !$0.flag("footer") }
        let selected = rows.filter { $0.flag("selected") }.count
        let state: TableCheck.Value = rows.isEmpty || selected == 0 ? .off : selected == rows.count ? .on : .mixed
        return TableCheck(value: state, label: "Select all rows", sizeClass: sizeClass,
                          title: labelled ? "Select all" : nil, titleStyle: head) {
            tree.fire(node.id, "selectAll", ["selected": .bool(state != .on)])
        }
        .padding(.leading, labelled ? 0 : TableMetrics.space("4"))
    }

    @ViewBuilder private func headCell(_ column: TableColumn, _ head: HazelStyle) -> some View {
        let direction = layout.sort?.column == column.key ? layout.sort.map { $0.ascending } : nil
        if column.sortable == true {
            Button { tree.fire(node.id, "sort", ["column": .string(column.key)]) } label: {
                SortLabel(label: column.label, direction: direction, end: column.end, style: head, sizeClass: sizeClass)
            }
            .buttonStyle(.plain)
            .frame(minHeight: TableMetrics.target)
            .contentShape(Rectangle())
            .accessibilityLabel(column.label)
            .accessibilityValue(direction.map { $0 ? "Sorted ascending" : "Sorted descending" } ?? "")
            .accessibilityHint("Sorts by \(column.label)")
        } else {
            Text(column.label).lineLimit(1).hzText(head, sizeClass)
                .accessibilityAddTraits(.isHeader)
        }
    }

    /// The compact sort: a system menu of the sortable columns, its label the current sort.
    private func sortMenu(_ columns: [TableColumn], _ head: HazelStyle) -> some View {
        let current = layout.sort.flatMap { sort in layout.columns.first { $0.key == sort.column } }
        let ascending = layout.sort?.ascending
        return Menu {
            ForEach(columns, id: \.key) { column in
                Button { tree.fire(node.id, "sort", ["column": .string(column.key)]) } label: {
                    if column.key == current?.key {
                        Label { Text(column.label) } icon: { Image(hazelIcon: "check") }
                    } else {
                        Text(column.label)
                    }
                }
            }
        } label: {
            SortLabel(label: current?.label ?? "Sort", direction: current == nil ? nil : ascending, end: false,
                      style: head, sizeClass: sizeClass, always: true)
                .frame(minHeight: TableMetrics.target)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("Sort")
        .accessibilityValue(current.map { "\($0.label), \(ascending == true ? "ascending" : "descending")" } ?? "")
    }
}

/// A sort control's face: the label and its chevron well (`sortMark`), filled while sorted; the well
/// sits on the inner side (before the label in an end column). `always` shows an unsorted well too.
private struct SortLabel: View {
    let label: String
    let direction: Bool?
    let end: Bool
    let style: HazelStyle
    let sizeClass: TesseraTheme.SizeClass
    var always = false

    var body: some View {
        let recipe = HazelControlStyles.table
        let sort = recipe.style(part: "sort", sizeClass: sizeClass)
        let mark = recipe.style(part: "sortMark", sizeClass: sizeClass)
        let sorted = direction != nil
        var ink = style
        if sorted { ink.color = .token(TesseraTheme.Colors.fg) }
        let well = HazelIcon(name: "chevron-down", size: TableMetrics.space("3"))
            .foregroundStyle((mark.color ?? .token(TesseraTheme.Colors.fg)).color)
            .rotationEffect(.degrees(direction == true ? 180 : 0))
            .frame(width: mark.size ?? 16, height: mark.size ?? 16)
            .background(RoundedRectangle(cornerRadius: mark.radius ?? 0, style: .continuous)
                .fill(sorted ? (mark.background ?? .token(TesseraTheme.Colors.secondary)).color : .clear))
            .opacity(sorted || always ? 1 : 0)
        return HStack(spacing: sort.gap ?? 4) {
            if end { well }
            Text(label).lineLimit(1).hzText(ink, sizeClass)
            if !end { well }
        }
    }
}

// MARK: - select check

/// The select column's check: the toggle recipe's `checkbox` box and mark, in a 44pt target.
struct TableCheck: View {
    enum Value { case off, on, mixed }

    let value: Value
    let label: String
    let sizeClass: TesseraTheme.SizeClass
    var title: String? = nil
    var titleStyle = HazelStyle()
    let action: () -> Void

    var body: some View {
        let options = ["appearance": "checkbox"]
        let states: Set<HazelState> = value == .on ? [.selected] : []
        let flags: Set<String> = value == .mixed ? ["indeterminate"] : []
        let recipe = HazelControlStyles.toggle
        let box = recipe.style(part: "box", options: options, flags: flags, states: states, sizeClass: sizeClass)
        let mark = recipe.style(part: "mark", options: options, flags: flags, states: states, sizeClass: sizeClass)
        let side = box.size ?? 18
        let shape = RoundedRectangle(cornerRadius: box.radius ?? 4, style: .continuous)
        Button(action: action) {
            HStack(spacing: TableMetrics.space("2")) {
                ZStack {
                    shape.fill((box.background ?? .clear).color)
                    shape.strokeBorder((box.ring?.color ?? .token(TesseraTheme.Colors.input)).color, lineWidth: box.ring?.width ?? 1)
                    if value != .off {
                        HazelIcon(name: value == .mixed ? "minus" : "check", size: mark.size ?? 16)
                            .foregroundStyle((box.color ?? .token(TesseraTheme.Colors.primary_fg)).color)
                    }
                }
                .frame(width: side, height: side)
                if let title { Text(title).lineLimit(1).hzText(titleStyle, sizeClass) }
            }
            .frame(minHeight: TableMetrics.target)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityValue(value == .on ? "Checked" : value == .mixed ? "Mixed" : "Unchecked")
        .accessibilityAddTraits(value == .on ? [.isToggle, .isSelected] : .isToggle)
    }
}

// MARK: - skeleton

/// Skeleton rows while `loading`: a bar per cell (`h-3.5 w-3/4`, an end column's `w-12` at its end) and
/// the check's well; on compact a list row's leading bar and a line per other column. The block fades
/// in after the recipe's delay (`skeletonIn`) and its bars pulse (`skeletonPulse`).
private struct TableSkeleton: View {
    let layout: TableLayout
    let count: Int
    let sizeClass: TesseraTheme.SizeClass

    var body: some View {
        let bar = HazelControlStyles.table.style(part: "skeletonBar", sizeClass: sizeClass)
        VStack(spacing: 0) {
            ForEach(0..<count, id: \.self) { index in
                Group {
                    if layout.list { listRow(bar) } else { columnRow(bar) }
                }
                .overlay(alignment: .top) {
                    if index > 0 { Rectangle().fill(TesseraTheme.resolvedColor(TesseraTheme.Colors.border).color).frame(height: 1) }
                }
            }
        }
        .accessibilityHidden(true)
        .hzEnter("table", part: "skeleton", sizeClass: sizeClass)
    }

    private func columnRow(_ bar: HazelStyle) -> some View {
        HStack(spacing: 0) {
            if layout.selectable {
                well(bar).padding(.leading, TableMetrics.space("4"))
                    .frame(width: TableMetrics.selectWidth, alignment: .leading)
            }
            ForEach(layout.columns, id: \.key) { column in
                GeometryReader { geo in
                    shape(bar)
                        .frame(width: column.end ? TableMetrics.space("12") : geo.size.width * 0.75,
                               height: TableMetrics.space("3.5"))
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: column.end ? .trailing : .leading)
                }
                .padding(layout.padding(column))
                .tableColumnFrame(layout.width(column), end: column.end)
            }
        }
        .frame(height: TableMetrics.rowHeight)
    }

    private func listRow(_ bar: HazelStyle) -> some View {
        let others = layout.columns.filter { $0.key != layout.primary?.key }
        return HStack(alignment: .top, spacing: TableMetrics.space("3")) {
            if layout.selectable { well(bar).frame(height: TableMetrics.space("6")) }
            GeometryReader { geo in
                VStack(alignment: .leading, spacing: TableMetrics.space("2")) {
                    shape(bar).frame(width: geo.size.width * 0.5, height: TableMetrics.space("3.5"))
                    ForEach(others, id: \.key) { _ in
                        HStack {
                            shape(bar).frame(width: geo.size.width * 0.25, height: TableMetrics.space("3"))
                            Spacer(minLength: 0)
                            shape(bar).frame(width: TableMetrics.space("12"), height: TableMetrics.space("3"))
                        }
                    }
                }
                .padding(.top, TableMetrics.space("1"))
            }
            .frame(height: TableMetrics.space("3.5") + CGFloat(others.count) * (TableMetrics.space("3") + TableMetrics.space("2")) + TableMetrics.space("1"))
        }
        .padding(.horizontal, TableMetrics.space("4"))
        .padding(.vertical, TableMetrics.space("3"))
    }

    private func shape(_ bar: HazelStyle) -> some View {
        RoundedRectangle(cornerRadius: bar.radius ?? 4, style: .continuous)
            .fill((bar.background ?? .token(TesseraTheme.Colors.secondary)).color)
            .hzLoop("table", part: "skeletonBar")
    }

    private func well(_ bar: HazelStyle) -> some View {
        shape(bar).frame(width: TableMetrics.space("4"), height: TableMetrics.space("4"))
    }
}

extension View {
    /// A column's box at regular width: its fixed width, or a share of the rest; content at its side.
    @ViewBuilder func tableColumnFrame(_ width: CGFloat?, end: Bool) -> some View {
        if let width {
            frame(width: width, alignment: end ? .trailing : .leading)
        } else {
            frame(minWidth: 0, maxWidth: .infinity, alignment: end ? .trailing : .leading)
        }
    }
}
