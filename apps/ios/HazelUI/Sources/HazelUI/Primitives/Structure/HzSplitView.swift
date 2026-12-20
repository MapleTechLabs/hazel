import SwiftUI

// Owned by lane S4. `ts:splitView` (`spec.ts`): the children are the content; the `sidebar` slot a
// column before it, the `detail` slot a panel after it (a thread, a preview), `rail` an icon column
// before them at regular width (hidden on a phone, as on the web).
// With a sidebar (not a `sidebarSheet`): a `NavigationSplitView`, collapsing on a phone. Otherwise
// regular width puts the content beside its detail panel (`detailWidth`), and compact (a phone)
// shows the content alone with its detail pushed over it, as the web's covers it, inside a
// navigation stack (a sheet outside one); the system's back or the sheet's dismissal raises
// `dismissDetail`. A `sidebarSheet` sidebar is a sheet while `sidebarOpen` (`dismissSidebar`).
struct HzSplitView: View {
    let tree: Tree
    let node: Node

    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzDetailPush) private var push
    @State private var compactColumn: NavigationSplitViewColumn = .sidebar

    private var hasSidebar: Bool { tree.slot("sidebar", of: node) != nil }
    private var hasDetail: Bool { tree.slot("detail", of: node) != nil }
    private var hasRail: Bool { tree.slot("rail", of: node) != nil }

    /// The rail: an icon column before the sidebar at regular width (the web's `--ts-split-rail`,
    /// `space-12 + space-1 + 1px`, on the sidebar's ground); hidden on a phone, as on the web.
    @ViewBuilder private var rail: some View {
        if hasRail {
            let width = TesseraTheme.space("12") + TesseraTheme.space("1") + 1
            VStack(spacing: 0) { SlotView(tree: tree, node: node, name: "rail") }
                .frame(width: width)
                .frame(maxHeight: .infinity, alignment: .top)
                .background(TesseraTheme.resolvedColor(TesseraTheme.Colors.sidebar).color)
                .overlay(alignment: .trailing) { Rectangle().fill(TesseraTheme.resolvedColor(TesseraTheme.Colors.border).color).frame(width: 1) }
        }
    }

    var body: some View {
        layout
            // Leaving the compact size, the pushed detail goes (it shows inline now) without closing
            // the Model's; back at the compact size the compact branch's `onAppear` pushes it again.
            .onChange(of: horizontal) { _, _ in push?.set(node.id, pushedDetail) }
            // A detail opening at any width marks its place on the stack (opened inline at the regular
            // width, a later compact one pushes it there, under screens the Model pushed since).
            .onChange(of: opensDetail, initial: true) { was, open in
                if open { push?.opened(node.id) } else if was { push?.set(node.id, nil) }
            }
    }

    /// A detail is open in a layout that pushes it at the compact width (no collapsing sidebar).
    private var opensDetail: Bool {
        let sheetSidebar = node[prop: "sidebarSheet"]?.bool == true
        guard push != nil, !hasSidebar || sheetSidebar, let slot = tree.slot("detail", of: node) else { return false }
        return tree.content(of: slot).contains { !$0.adaptiveHidden(.compact) }
    }

    @ViewBuilder private var layout: some View {
        let recipe = HazelControlStyles.splitView
        let root = recipe.style(sizeClass: horizontal == .compact ? .compact : .regular)
        // A sidebar that is not a sheet keeps the system's collapsing split view (the sidebar first,
        // the content pushed over it); otherwise a phone shows the content itself.
        let sheetSidebar = node[prop: "sidebarSheet"]?.bool == true
        if horizontal == .compact, !hasSidebar || sheetSidebar {
            // The content is the screen itself (its own bar and scroll), as with no split view.
            ChildrenView(tree: tree, node: node)
                .hzScreenIdealHeight()
                // The detail is a screen of its own (its bar, its back) on the navigation's stack.
                // Not on disappearing: the pushed detail covers this, and the navigation drops a detail
                // whose split view has left the tree.
                .onAppear { push?.set(node.id, pushedDetail) }
                .onChange(of: pushedDetail) { _, next in push?.set(node.id, next) }
                .sheet(isPresented: dismissBinding(hasDetail && push == nil, event: "dismissDetail")) {
                    ScrollView { slot("detail") }
                        .presentationDetents([.medium, .large])
                        .presentationDragIndicator(.visible)
                        .presentationBackground(TesseraTheme.resolvedColor(TesseraTheme.Colors.bg).color)
                }
                .sheet(isPresented: dismissBinding(
                    hasSidebar && node[prop: "sidebarSheet"]?.bool == true && node[prop: "sidebarOpen"]?.bool == true,
                    event: "dismissSidebar"
                )) {
                    ScrollView { slot("sidebar") }
                        .presentationDetents([.large])
                        .presentationDragIndicator(.visible)
                        .presentationBackground(TesseraTheme.resolvedColor(TesseraTheme.Colors.bg).color)
                }
        } else if hasSidebar {
            splitWithSidebar(root, recipe: recipe)
        } else {
            HStack(spacing: 0) {
                rail
                content(root)
                if hasDetail {
                    Divider()
                    ScrollView { slot("detail") }
                        .frame(width: detailWidth)
                }
            }
            .hzScreenIdealHeight()
        }
    }

    /// The panel's width: `detailWidth`, else the renderer's 400, within `detailMin`/`detailMax`.
    private var detailWidth: CGFloat {
        let width = node[prop: "detailWidth"]?.number.map { CGFloat($0) } ?? 400
        let low = node[prop: "detailMin"]?.number.map { CGFloat($0) } ?? 320
        let high = node[prop: "detailMax"]?.number.map { CGFloat($0) } ?? 1200
        return min(max(width == 0 ? 400 : width, low == 0 ? 320 : low), high == 0 ? 1200 : high)
    }

    private func content(_ root: HazelStyle) -> some View {
        VStack(alignment: .leading, spacing: 0) { ChildrenView(tree: tree, node: node) }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(root.background?.color ?? .clear)
    }

    private func slot(_ name: String) -> some View {
        VStack(alignment: .leading, spacing: 0) { SlotView(tree: tree, node: node, name: name) }
            .frame(maxWidth: .infinity, alignment: .topLeading)
    }

    /// The detail pushed on the navigation around this (`DetailPush`), in the compact layout that
    /// pushes it (not a collapsing sidebar split's, which shows it itself): its screen, or the whole
    /// slot when it holds several children (`.detail(a, b)`).
    private var pushedDetail: NodeId? {
        let sheetSidebar = node[prop: "sidebarSheet"]?.bool == true
        guard push != nil, horizontal == .compact, !hasSidebar || sheetSidebar,
              let slot = tree.slot("detail", of: node) else { return nil }
        let children = tree.content(of: slot).filter { !$0.adaptiveHidden(.compact) }
        return children.count > 1 ? slot.id : children.first?.id
    }

    /// Shown while `shown`; the system's dismissal (a swipe, a tap outside) raises `event`.
    private func dismissBinding(_ shown: Bool, event: String) -> Binding<Bool> {
        Binding(get: { shown }, set: { open in if !open && shown { tree.fire(node.id, event) } })
    }

    private func splitWithSidebar(_ root: HazelStyle, recipe: HazelStyleSheet) -> some View {
        let detail = tree.content(of: node).map(\.id)
        let sidebar = recipe.style(part: "sidebar", sizeClass: .regular)
        return NavigationSplitView(preferredCompactColumn: $compactColumn) {
            HStack(spacing: 0) {
                if horizontal != .compact { rail }
                ScrollView { slot("sidebar") }
            }
                .background(sidebar.background?.color ?? .clear)
                .toolbar(.hidden, for: .navigationBar)
                // The web's sidebar is 5 * space-12 wide.
                .navigationSplitViewColumnWidth(TesseraTheme.space("12") * 5)
        } detail: {
            HStack(spacing: 0) {
                content(root)
                if hasDetail {
                    Divider()
                    ScrollView { slot("detail") }.frame(width: detailWidth)
                }
            }
            .environment(\.hzNavigationBar, true)
        }
        .navigationSplitViewStyle(.balanced)
        .hzScreenIdealHeight()
        // The Model chose new content (a channel): a compact split view shows it.
        .onChange(of: detail) { _, next in if !next.isEmpty { compactColumn = .detail } }
    }
}
