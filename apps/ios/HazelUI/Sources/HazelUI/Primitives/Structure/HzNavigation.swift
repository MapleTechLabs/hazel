import SwiftUI

// Owned by lane S4. `ts:navigation`: a `NavigationStack` over its children, the first the root and
// each later one pushed; `rootToolbar` joins the root's bar. The route and the stack follow each other (`NavigationRoute`).
struct HzNavigation: View {
    let tree: Tree
    let node: Node

    @State private var path: [NodeId]
    /// A compact split view's detail, pushed over the route's screens (`DetailPush`); `base` is how
    /// many screens were pushed under it, so a screen the Model pushes later goes over it.
    @State private var detail: (owner: NodeId, id: NodeId, base: Int)?
    /// The detail the stack just popped: its split view asks for it again (the screen under it
    /// appearing) until the Model has closed it.
    @State private var dropped: NodeId?
    /// Each open detail's `base`, by its split view, kept while the detail is open but not pushed (a
    /// pass at the regular width shows it inline), so pushed again it goes back where it was.
    @State private var bases: [NodeId: Int] = [:]

    init(tree: Tree, node: Node) {
        self.tree = tree
        self.node = node
        _path = State(initialValue: NavigationRoute.path(of: tree.content(of: node).map(\.id)))
    }

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let screens = tree.content(of: node).map(\.id)
        let recipe = TesseraTheme.Recipes.navigation.style(sizeClass: .compact)
        NavigationStack(path: $path) {
            Group {
                if let root = screens.first.flatMap({ tree.node($0) }) {
                    NodeView(tree: tree, node: root)
                        .environment(\.hzStackRoot, true)
                        .toolbar {
                            // `rootToolbar`: the root's bar end, after the screen's own items.
                            if let items = tree.slot("rootToolbar", of: node), !items.children.isEmpty {
                                ToolbarItem(placement: .topBarTrailing) { ChildrenView(tree: tree, node: items).tint(.primary) }
                            }
                        }
                }
            }
            .navigationDestination(for: NodeId.self) { id in
                // `pushedTabBar: hidden`: a pushed screen has the whole height; the tab bar around this
                // shows again at the root.
                if let screen = tree.node(id) {
                    Group {
                        if screen.tag == "ts:slot" {
                            // A split view's detail of several children (`.detail(a, b)`): all of them.
                            VStack(alignment: .leading, spacing: 0) { NodeView(tree: tree, node: screen) }
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                        } else {
                            NodeView(tree: tree, node: screen)
                        }
                    }
                        .toolbar(node[prop: "pushedTabBar"]?.string == "hidden" ? .hidden : .automatic, for: .tabBar)
                } else if detail?.id == id {
                    // A split view's detail the Model closed while it showed (its split view, covered
                    // by it, is not drawn to say so): the stack drops it.
                    Color.clear.onAppear { detail = nil }
                }
            }
        }
        .frame(maxWidth: recipe.fill == true ? .infinity : nil)
        .hzScreenIdealHeight()
        .environment(\.hzNavigationBar, true)
        .environment(\.hzDetailPush, DetailPush(set: { owner, id in
            if let id {
                let base = bases[owner] ?? NavigationRoute.path(of: screens).count
                bases[owner] = base
                if id != dropped { detail = (owner, id, base) }
            } else {
                dropped = nil
                if detail?.owner == owner { detail = nil }
                // Closed (not only shown inline): the next detail goes over the screens then pushed.
                let open = tree.node(owner).flatMap { tree.slot("detail", of: $0) }.map { !tree.content(of: $0).isEmpty }
                if open != true { bases[owner] = nil }
            }
        }, opened: { owner in
            if bases[owner] == nil { bases[owner] = NavigationRoute.path(of: screens).count }
        }))
        // The Model pushed or popped, or a split view's detail came or went: the stack shows it.
        .onChange(of: screens) { _, next in
            // A detail whose split view (or itself) left the tree goes with it.
            if let shown = detail, tree.node(shown.owner) == nil || tree.node(shown.id) == nil {
                detail = nil
                dropped = nil
            }
            bases = bases.filter { tree.node($0.key) != nil }
            let route = NavigationRoute.path(of: next, detail: detail.map { ($0.id, $0.base) })
            if path != route { path = route }
        }
        .onChange(of: detail?.id) { _, _ in
            let route = NavigationRoute.path(of: screens, detail: detail.map { ($0.id, $0.base) })
            if path != route { path = route }
        }
        // The stack popped (back button, swipe): raise `pop` so the Model follows; a pushed detail
        // that the stack dropped raises its split view's `dismissDetail` first.
        .onChange(of: path) { _, next in
            var next = next
            if let shown = detail {
                if let at = next.firstIndex(of: shown.id) {
                    next.remove(at: at)
                } else {
                    detail = nil
                    dropped = shown.id
                    tree.fire(shown.owner, "dismissDetail")
                    if next == NavigationRoute.path(of: screens) { return }
                }
            }
            switch NavigationRoute.change(route: screens, path: next) {
            case .none:
                break
            case let .pop(depth):
                // Unhandled, the Model keeps its route and the stack goes back to it.
                if !tree.fire(node.id, "pop", ["depth": .number(Double(depth))]) {
                    path = NavigationRoute.path(of: screens, detail: detail.map { ($0.id, $0.base) })
                }
            case .resync:
                path = NavigationRoute.path(of: screens, detail: detail.map { ($0.id, $0.base) })
            }
        }
    }
}

/// The mapping between a navigation's children (the route) and its `NavigationStack` path.
enum NavigationRoute {
    enum Change: Equatable {
        /// The path is the route's.
        case none
        /// The stack dropped its top `depth` screens.
        case pop(depth: Int)
        /// The path differs in a way only the Model may cause: restore the route.
        case resync
    }

    /// The pushed screens: every child after the root.
    static func path(of route: [NodeId]) -> [NodeId] { Array(route.dropFirst()) }

    /// The pushed screens with a split view's detail among them: over the `base` screens pushed when
    /// it opened, under any the Model pushed since (Overview from a channel's Details), so the
    /// Model's newest screen is the one in front.
    static func path(of route: [NodeId], detail: (id: NodeId, base: Int)?) -> [NodeId] {
        let pushed = path(of: route)
        guard let detail else { return pushed }
        let at = min(detail.base, pushed.count)
        return Array(pushed[..<at]) + [detail.id] + Array(pushed[at...])
    }

    static func change(route: [NodeId], path: [NodeId]) -> Change {
        let expected = Self.path(of: route)
        if path == expected { return .none }
        if path.count < expected.count, Array(expected.prefix(path.count)) == path {
            return .pop(depth: expected.count - path.count)
        }
        return .resync
    }
}
