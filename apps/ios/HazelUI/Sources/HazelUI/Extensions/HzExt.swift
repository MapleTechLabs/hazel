import SwiftUI

/// `ts:ext`: an extension's placeholder (`h.extension(def, props)`). Draws the view registered under
/// its `ext` name with its `args`; otherwise its `fallback` slot, or nothing.
struct HzExt: View {
    let tree: Tree
    let node: Node
    @Environment(\.hzScreenFills) private var screenFills
    @Environment(\.hazelTheme) private var theme

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let name = node[prop: "ext"]?.string ?? ""
        let id = node.id
        let tree = tree
        let inset = screenFills || HazelExtensions.presents(name) ? 0 : TesseraTheme.space("0", theme: theme)
        Group {
            // Like the web, it draws only once it has both its name and its props.
            if let args = node[prop: "args"],
               let view = HazelExtensions.view(name, args: args, send: { [weak node, weak tree] event, payload in
                   guard let tree, let node, tree.node(id) === node, node[prop: "ext"]?.string == name,
                         node[prop: "args"] == args, node.events.contains(event) else { return }
                   tree.fire(id, event, payload)
               }) {
                view
            } else if tree.slot("fallback", of: node) != nil {
                VStack(alignment: .leading, spacing: 0) { SlotView(tree: tree, node: node, name: "fallback") }
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(.horizontal, inset)
    }
}
