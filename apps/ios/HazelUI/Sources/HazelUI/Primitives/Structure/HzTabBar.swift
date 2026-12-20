import SwiftUI

// Owned by lane S4. `ts:tabBar`: `style: app` is the system tab bar (`TabView`) over the selected
// tab's content (the children), its `accessory` slot over the bar; `style: page` is an in-page strip of tabs (a channel's, a queue's
// Open/Snoozed/Done) over the children, scrolling sideways when it does not fit. A tap raises
// `change {id}`; the bar moves when the Model sets `selected`.
struct HzTabBar: View {
    nonisolated static let reorder: HostFeature = .reorder

    let tree: Tree
    let node: Node

    var body: some View {
        let mode = node.presentation.mode
        if mode == .custom || (mode == nil && node[prop: "appearance"]?.string == "page") {
            PageTabs(tree: tree, node: node)
        } else {
            AppTabs(tree: tree, node: node)
        }
    }
}

/// `style: page`: the tabs as a strip, the selected one underlined in the brand colour.
struct PageTabs: View {
    let tree: Tree
    let node: Node

    var body: some View {
        let tabs = (try? node[prop: "tabs"]?.decode([TabData].self)) ?? []
        let chosen = node[prop: "selected"]?.string
        let current = tabs.contains { $0.id == chosen } ? chosen ?? "" : tabs.first?.id ?? ""
        let recipe = HazelControlStyles.tabBar
        let options = ["appearance": "page"]
        let root = recipe.style(options: options, sizeClass: .compact)
        VStack(alignment: .leading, spacing: root.rowGap ?? 16) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 0) {
                    ForEach(tabs, id: \.id) { tab in
                        let selected = tab.id == current
                        Button {
                            if !selected {
                                UISelectionFeedbackGenerator().selectionChanged()
                                tree.fire(node.id, "change", ["id": .string(tab.id)])
                            }
                        } label: {
                            HStack(spacing: 6) {
                                if let icon = tab.icon { StructureIcon.image(icon) }
                                Text(tab.label).lineLimit(1)
                                if let badge = tab.badge {
                                    Text(String(Int(badge))).monospacedDigit()
                                        .foregroundStyle(TesseraTheme.resolvedColor(TesseraTheme.Colors.muted_fg).color)
                                }
                            }
                            .font(.subheadline.weight(selected ? .semibold : .regular))
                            .foregroundStyle(selected ? TesseraTheme.resolvedColor(TesseraTheme.Colors.fg).color : TesseraTheme.resolvedColor(TesseraTheme.Colors.muted_fg).color)
                            .padding(.horizontal, 10)
                            .frame(minHeight: 44)
                            .overlay(alignment: .bottom) {
                                Rectangle()
                                    .fill(selected ? TesseraTheme.resolvedColor(TesseraTheme.Colors.primary).color : .clear)
                                    .frame(height: 2)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .contextMenu {
                            if node.flag("reorderable"), node.events.contains("move"), let i = tabs.firstIndex(where: { $0.id == tab.id }) {
                                if i > 0 {
                                    Button("Move earlier") {
                                        move(tab.id, earlier: true)
                                    }
                                }
                                if i + 1 < tabs.count {
                                    Button("Move later") {
                                        move(tab.id, earlier: false)
                                    }
                                }
                            }
                        }
                        .accessibilityAddTraits(selected ? [.isSelected, .isButton] : .isButton)
                    }
                }
            }
            .overlay(alignment: .bottom) { Rectangle().fill(TesseraTheme.resolvedColor(TesseraTheme.Colors.border).color).frame(height: 1) }
            VStack(alignment: .leading, spacing: 0) { ChildrenView(tree: tree, node: node) }
                .frame(maxWidth: .infinity, alignment: .topLeading)
        }
    }
}

extension PageTabs {
    @discardableResult
    func move(_ id: String, earlier: Bool) -> Bool {
        guard tree.node(node.id) === node, node.flag("reorderable"), node.events.contains("move"),
              let tabs = try? node[prop: "tabs"]?.decode([TabData].self),
              let i = tabs.firstIndex(where: { $0.id == id }), earlier ? i > 0 : i + 1 < tabs.count else { return false }
        let target = earlier ? i - 1 : i + 2
        let before: JSONValue = target < tabs.count ? .string(tabs[target].id) : .null
        return tree.fire(node.id, "move", ["id": .string(id), "before": before])
    }
}

/// `style: app`: the system tab bar.
private struct AppTabs: View {
    let tree: Tree
    let node: Node

    var body: some View {
        let tabs = (try? node[prop: "tabs"]?.decode([TabData].self)) ?? []
        let chosen = node[prop: "selected"]?.string
        let current = tabs.contains { $0.id == chosen } ? chosen ?? "" : tabs.first?.id ?? ""
        let selection = Binding(
            get: { current },
            set: { id in tree.fire(node.id, "change", ["id": .string(id)]) }
        )
        TabView(selection: selection) {
            ForEach(tabs, id: \.id) { tab in
                Tab(value: tab.id) {
                    if tab.id == current { TabPanel(tree: tree, node: node) }
                } label: {
                    Label { Text(tab.label) } icon: { StructureIcon.image(tab.icon ?? "") }
                }
                .badge(Int(tab.badge ?? 0))
            }
        }
        // The selected tab in the brand colour, as the web's bar.
        .tint(TesseraTheme.resolvedColor(TesseraTheme.Colors.primary).color)
        .modifier(TabAccessory(tree: tree, node: node))
        .hzScreenIdealHeight()
    }
}

/// The `accessory` slot (a running call's bar) as the system's tab bar accessory, over the bar on
/// every tab; none without the slot. The TabView keeps its identity either way, so its tabs' stacks
/// are not rebuilt when a call starts or ends.
private struct TabAccessory: ViewModifier {
    let tree: Tree
    let node: Node

    func body(content: Content) -> some View {
        let isEnabled = tree.slot("accessory", of: node) != nil
        if #available(iOS 26.1, *) {
            content.tabViewBottomAccessory(isEnabled: isEnabled) {
                SlotView(tree: tree, node: node, name: "accessory")
            }
        } else {
            content.tabViewBottomAccessory {
                if isEnabled { SlotView(tree: tree, node: node, name: "accessory") }
            }
        }
    }
}

/// The selected tab's content: the tab bar's children, top aligned on the recipe's panel.
private struct TabPanel: View {
    let tree: Tree
    let node: Node

    var body: some View {
        let recipe = HazelControlStyles.tabBar
        let root = recipe.style(sizeClass: .compact)
        let bar = recipe.style(part: "bar", sizeClass: .compact)
        VStack(alignment: .leading, spacing: 0) { ChildrenView(tree: tree, node: node) }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(root.background?.color ?? .clear)
            .toolbarBackground(bar.background?.color ?? .clear, for: .tabBar)
            .toolbarBackground(.visible, for: .tabBar)
    }
}

/// `Content.Tab` (`content.ts`).
private struct TabData: Decodable {
    let id: String
    let label: String
    let icon: String?
    let badge: Double?
}
