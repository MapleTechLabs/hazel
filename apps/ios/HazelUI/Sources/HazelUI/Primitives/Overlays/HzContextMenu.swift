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
    @discardableResult
    func adjust(_ id: String, to value: Double) -> Bool {
        guard tree.node(node.id) === node, tree.handles(node.id, "change"), value.isFinite,
              let entry = OverlayMenuEntry.groups(node[prop: "entries"]).flatMap(\.entries).first(where: { $0.id == id }),
              entry.disabled != true, entry.entries == nil, let range = entry.range,
              range.step > 0, range.max > range.min, value >= range.min, value <= range.max else { return false }
        return tree.fire(node.id, "change", ["id": .string(id), "value": .number(value)])
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) { ChildrenView(tree: tree, node: node) }
            .contentShape(Rectangle())
            .contextMenu {
                OverlayMenuItems(groups: OverlayMenuEntry.groups(node[prop: "entries"]), adjust: { entry in
                    level = entry.range?.value ?? 0
                    adjusting = entry
                }) { id in
                    tree.fire(node.id, "select", ["id": .string(id)])
                }
            }
            .sheet(item: $adjusting) { entry in
                if let range = entry.range, range.max > range.min, range.step > 0 {
                    VStack {
                        Text(entry.label).font(.headline)
                        Slider(value: $level, in: range.min...range.max, step: range.step)
                            .accessibilityLabel(entry.label)
                            .onChange(of: level) { _, value in
                                adjust(entry.id, to: value)
                            }
                        Button("Done") { adjusting = nil }
                    }.padding().presentationDetents([.medium])
                }
            }
    }
}
