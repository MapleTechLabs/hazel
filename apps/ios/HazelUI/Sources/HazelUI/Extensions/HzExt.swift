import SwiftUI

/// `ts:ext`: an extension's placeholder (`h.extension(def, props)`). Draws the view registered under
/// its `ext` name with its `args`; otherwise its `fallback` slot, or nothing.
struct HzExt: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzScreenFills) private var screenFills
    @Environment(\.tesseraSurface) private var surface

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let name = node[prop: "ext"]?.string ?? ""
        let role = node[prop: "styleRole"]?.string
        let baseRoot = TesseraTheme.Recipes.style(.primitive("ext"), role: role, surface: surface, sizeClass: sizeClass)
        let extRoot = TesseraTheme.Recipes.resolve(.`extension`(name), surface: surface)?.style(sizeClass: sizeClass)
        let root = extRoot.map { baseRoot.merged($0) } ?? baseRoot
        let id = node.id
        let tree = tree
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
                    .hzBox(TesseraTheme.Recipes.style(.primitive("ext"), surface: surface, part: "content", sizeClass: sizeClass))
            }
        }
        // In a screen whose content fills it, the extension is the content: edge to edge. One that only
        // presents (a sheet) takes no room at all.
        .padding(.leading, screenFills || HazelExtensions.presents(name) ? 0 : (root.marginStart ?? root.marginX ?? 0))
        .padding(.trailing, screenFills || HazelExtensions.presents(name) ? 0 : (root.marginEnd ?? root.marginX ?? 0))
        .padding(.bottom, screenFills || HazelExtensions.presents(name) ? 0 : (root.marginBottom ?? 0))
    }
}
