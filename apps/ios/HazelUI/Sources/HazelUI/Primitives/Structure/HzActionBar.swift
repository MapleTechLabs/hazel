import SwiftUI

// Owned by lane S4. `hz:actionBar`: the bulk actions for a selection while `open` (today's customers
// `bulkBar`): the `label` pill ("3 selected"), the `actions` slot, and a close that raises `dismiss`.
//
// In a navigation stack (the app) it is the system's own selection bar, as Photos' and Mail's: the
// stack's bottom toolbar in Liquid Glass, the tab bar hidden while it shows, so it never scrolls with
// the page it acts on. Elsewhere (a plain screen, a snapshot) it draws the recipe's floating bar where
// it sits, centred, sliding up as it opens (`slideUpIn`). Closed, it draws nothing.
struct HzActionBar: View {
    let tree: Tree
    let node: Node
    @Environment(\.hzNavigationBar) private var navigationBar
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = HazelTheme.SizeClass(horizontal)
        let open = node.flag("open")
        if navigationBar {
            Color.clear.frame(width: 0, height: 0)
                .accessibilityHidden(true)
                .toolbar {
                    if open {
                        if let label = node.string("label"), !label.isEmpty {
                            ToolbarItem(placement: .bottomBar) {
                                Text(label).lineLimit(1).fixedSize()
                                    .hzText(HazelTheme.Recipes.actionBar.style(part: "label", sizeClass: sizeClass)
                                        .merged(HazelTheme.Style(color: HazelTheme.Colors.fg)), sizeClass)
                                    .accessibilityAddTraits(.updatesFrequently)
                            }
                            .sharedBackgroundVisibility(.hidden)
                        }
                        ToolbarSpacer(.flexible, placement: .bottomBar)
                        if let actions = tree.slot("actions", of: node), !actions.children.isEmpty {
                            ToolbarItem(placement: .bottomBar) {
                                HStack(spacing: HazelTheme.space["1"] ?? 4) { ChildrenView(tree: tree, node: actions) }
                                    .tint(.primary)
                                    .environment(\.hzBarItem, true)
                                    .environment(\.hzInRow, true)
                                    .fixedSize()
                            }
                        }
                        ToolbarItem(placement: .bottomBar) {
                            Button { tree.fire(node.id, "dismiss") } label: {
                                HazelIcon(name: "close", size: HazelTheme.space["4"])
                            }
                            .tint(.primary)
                            .accessibilityLabel("Clear selection")
                        }
                    }
                }
                .toolbar(open ? .hidden : .automatic, for: .tabBar)
                .toolbarVisibility(open ? .visible : .automatic, for: .bottomBar)
        } else if open {
            ActionBarPanel(tree: tree, node: node, sizeClass: sizeClass)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, sizeClass == .compact ? HazelTheme.space["2"] ?? 8 : 0)
                .padding(.vertical, HazelTheme.space["4"] ?? 16)
                .hzEnter("actionBar", sizeClass: sizeClass)
        }
    }
}

/// The recipe's bar: the label pill, the actions (wrapping onto a second line on a narrow screen, as
/// the web's phone layout does), and the close.
private struct ActionBarPanel: View {
    let tree: Tree
    let node: Node
    let sizeClass: HazelTheme.SizeClass

    var body: some View {
        let recipe = HazelTheme.Recipes.actionBar
        let root = recipe.style(sizeClass: sizeClass)
        let label = recipe.style(part: "label", sizeClass: sizeClass)
        let actions = recipe.style(part: "actions", sizeClass: sizeClass)
        let dismiss = recipe.style(part: "dismiss", sizeClass: sizeClass)
        let text = node.string("label") ?? ""
        let bar = { (wrap: Bool) in
            HStack(spacing: root.gap ?? 0) {
                if !text.isEmpty {
                    Text(text).lineLimit(1).fixedSize().hzText(label, sizeClass).hzBox(label)
                        .accessibilityAddTraits(.updatesFrequently)
                }
                Group {
                    if wrap {
                        ActionsFlow(spacing: actions.gap ?? 0) { SlotView(tree: tree, node: node, name: "actions") }
                    } else {
                        HStack(spacing: actions.gap ?? 0) { SlotView(tree: tree, node: node, name: "actions") }
                    }
                }
                .environment(\.hzInRow, true)
                Button { tree.fire(node.id, "dismiss") } label: {
                    HazelIcon(name: "close", size: HazelTheme.space["4"])
                        .foregroundStyle((dismiss.color ?? HazelTheme.Colors.mutedFg).color)
                        .frame(width: dismiss.size ?? 28, height: dismiss.size ?? 28)
                        // A 44pt target around the 28pt face.
                        .contentShape(Rectangle().inset(by: -((TableMetrics.target - (dismiss.size ?? 28)) / 2)))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear selection")
            }
        }
        ViewThatFits(in: .horizontal) {
            bar(false).fixedSize()
            bar(true)
        }
        .foregroundStyle((root.color ?? HazelTheme.Colors.fg).color)
        .padding(.horizontal, root.paddingX ?? 0)
        .padding(.vertical, root.paddingY ?? 0)
        .background(RoundedRectangle(cornerRadius: root.radius ?? 0, style: .continuous)
            .fill((root.background ?? HazelTheme.Colors.overlay).color))
        .hzBorder(root)
        .hzShadow(root)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(text)
    }
}

/// The actions laid out left to right, onto further lines when the bar is narrower than them.
private struct ActionsFlow: Layout {
    let spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(proposal.width ?? .infinity, subviews)
        let width = rows.map { $0.width }.max() ?? 0
        let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(bounds.width, subviews) {
            var x = bounds.minX
            for index in row.items {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: .unspecified)
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(_ limit: CGFloat, _ subviews: Subviews) -> [Row] {
        var rows: [Row] = [Row()]
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            let next = rows[rows.count - 1].items.isEmpty ? size.width : rows[rows.count - 1].width + spacing + size.width
            if next > limit, !rows[rows.count - 1].items.isEmpty {
                rows.append(Row())
            }
            var row = rows[rows.count - 1]
            row.width = row.items.isEmpty ? size.width : row.width + spacing + size.width
            row.height = max(row.height, size.height)
            row.items.append(index)
            rows[rows.count - 1] = row
        }
        return rows
    }
}
