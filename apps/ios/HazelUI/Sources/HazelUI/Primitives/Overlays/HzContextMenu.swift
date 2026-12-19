import SwiftUI

// `ts:contextMenu` on iOS (lane S3): the system context menu (`contextMenu`, a long press or a
// secondary click) on its children, from the same entries as `ts:menu`; a pick raises `select`.
// The open menu is the system's own and is never drawn in place.
struct HzContextMenu: View {
    nonisolated static let adjustRange: HostFeature = .adjustRange

    let tree: Tree
    let node: Node
    @State private var adjusting: OverlayMenuEntry?
    @State private var level: Double = 0

    /// The presenter may outlive the menu it opened. Check the current entry and bounds
    /// before forwarding the slider value to the model.
    func adjustment(_ id: String) -> OverlayMenuRange? {
        guard tree.node(node.id) === node, !tree.insideRetiredSubtree(node.id), tree.handles(node.id, "change") else {
            return nil
        }
        return OverlayMenuEntry.groups(node[prop: "entries"]).flatMap(\.entries)
            .first(where: { $0.id == id })?.adjustableRange
    }

    @discardableResult
    func adjust(_ id: String, to value: Double) -> Bool {
        guard let range = adjustment(id), value.isFinite, (range.min...range.max).contains(value) else { return false }
        return tree.fire(node.id, "change", ["id": .string(id), "value": .number(value)])
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) { ChildrenView(tree: tree, node: node) }
            .contentShape(Rectangle())
            .contextMenu {
                let adjust: ((OverlayMenuEntry) -> Void)? = tree.handles(node.id, "change") ? { entry in
                    guard let range = adjustment(entry.id) else { return }
                    level = range.value
                    adjusting = entry
                } : nil
                OverlayMenuItems(groups: OverlayMenuEntry.groups(node[prop: "entries"]), adjust: adjust) { id in
                    tree.fire(node.id, "select", ["id": .string(id)])
                }
            }
            .sheet(item: $adjusting) { entry in
                VStack {
                    Text(entry.label).font(.headline)
                    if let range = adjustment(entry.id) {
                        Slider(value: Binding(get: { min(range.max, max(range.min, level)) }, set: { value in
                            if adjust(entry.id, to: value) { level = value }
                        }), in: range.min...range.max, step: range.step)
                            .accessibilityLabel(entry.label)
                            .onChange(of: range.value) { _, value in level = value }
                    } else {
                        Text("This control is no longer available.")
                    }
                    Button("Done") { adjusting = nil }
                }.padding().presentationDetents([.medium])
            }
    }
}
