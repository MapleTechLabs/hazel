import SwiftUI

// Owned by lane S4. `ts:action`: a section's header action around its icon children. A press raises
// `press`; with `entries` it is a system menu (`Menu`, one submenu level) whose choice raises `select`.
struct HzAction: View {
    let tree: Tree
    let node: Node

    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.hzRoundAction) private var round
    @Environment(\.hzSectionAction) private var inSection
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hovering = false

    var body: some View {
        let label = node[prop: "label"]?.string ?? ""
        let groups = (try? node[prop: "entries"]?.decode([MenuGroupData].self)) ?? []
        Group {
            if groups.isEmpty {
                Button { tree.fire(node.id, "press") } label: { EmptyView() }
                    .buttonStyle(PressStyle { pressed in face(interactionStates(pressed: pressed, hovering: hovering)) })
            } else {
                Menu {
                    ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                        Section(group.title ?? "") {
                            ForEach(group.entries, id: \.id) { entry in
                                if let sub = entry.entries, !sub.isEmpty {
                                    Menu {
                                        ForEach(sub, id: \.id) { leaf($0) }
                                    } label: { entryLabel(entry) }
                                    .disabled(entry.disabled == true)
                                } else {
                                    leaf(entry)
                                }
                            }
                        }
                    }
                } label: { face(hovering ? [.hover] : []) }
                .buttonStyle(.plain)
            }
        }
        .onHover { hovering = $0 }
        .accessibilityLabel(label)
    }

    /// The 32pt square around the icon children, in the recipe's state.
    private func face(_ states: Set<HazelState>) -> some View {
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
        var root = HazelControlStyles.action.style(states: states, sizeClass: sizeClass)
        var icon = HazelControlStyles.action.style(part: "icon", sizeClass: sizeClass)
        if round {
            // A collapsible section's "+": round and muted, 28pt with a 12pt icon at regular widths.
            root.radius = TesseraTheme.resolvedRadius("full")
            if states.isEmpty { root.color = .token(TesseraTheme.Colors.muted_fg) }
            if sizeClass == .regular {
                root.size = TesseraTheme.space("7")
                icon.size = TesseraTheme.space("3")
            }
        }
        let shape = RoundedRectangle(cornerRadius: min(root.radius ?? 0, 1000), style: .continuous)
        return ChildrenView(tree: tree, node: node)
            // In a section's header the icon takes the recipe's size, as the web's 14pt (12pt round, regular).
            .environment(\.hzIconSize, inSection ? icon.size : nil)
            .hzSize(icon)
            .hzSize(root)
            .foregroundStyle(root.color?.color ?? Color.primary)
            .background(shape.fill(root.background?.color ?? .clear))
            // In a section's header the actions sit flush in a row after its title: each grows
            // only up, down and towards the row's end, where the next one (drawn over it) or the
            // section's own padding is.
            .hzHitTarget(inSection ? [.top, .bottom, .trailing] : .all)
            .animation(controlAnimation(root, reduceMotion: reduceMotion), value: states)
    }

    private func leaf(_ entry: MenuEntryData) -> some View {
        Button(role: entry.destructive == true ? .destructive : nil) {
            tree.fire(node.id, "select", ["id": .string(entry.id)])
        } label: { entryLabel(entry) }
        .disabled(entry.disabled == true)
    }

    @ViewBuilder private func entryLabel(_ entry: MenuEntryData) -> some View {
        if entry.checked == true {
            Label(entry.label, systemImage: "checkmark")
        } else if let icon = entry.icon {
            Label { Text(entry.label) } icon: { StructureIcon.image(icon) }
        } else {
            Text(entry.label)
        }
    }
}

/// `Content.MenuGroups` (`content.ts`): entries in groups, one submenu level.
private struct MenuGroupData: Decodable {
    let title: String?
    let entries: [MenuEntryData]
}

private struct MenuEntryData: Decodable {
    let id: String
    let label: String
    let icon: String?
    let destructive: Bool?
    let disabled: Bool?
    let checked: Bool?
    let entries: [MenuEntryData]?
}
