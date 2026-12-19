import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). `ts:banner`: a notice in its tone's
// colours, its icon, title and description, its content, the `actions` slot, and a dismiss button.
// `callout` is a padded card; `bar` a single row (a channel's join or sync strip).
struct HzBanner: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let options = node.options(["tone", "style"])
        let part = { (name: String?) in TesseraTheme.Recipes.banner.style(part: name, options: options, sizeClass: sizeClass) }
        let root = part(nil), icon = part("icon"), content = part("content"), dismiss = part("dismiss")
        let bar = options["style"] == "bar"
        let title = node[prop: "title"]?.string ?? ""
        let description = node[prop: "description"]?.string ?? ""
        HStack(alignment: bar ? .center : .top, spacing: root.gap ?? 0) {
            if let name = node[prop: "icon"]?.string {
                HazelIcon(name: name, size: icon.size ?? 20)
                    .padding(.vertical, icon.paddingY ?? 0)
                    .accessibilityHidden(true)
            }
            let layout = content.layout == .row
                ? AnyLayout(HStackLayout(spacing: content.gap ?? 0))
                : AnyLayout(VStackLayout(alignment: .leading, spacing: content.rowGap ?? 0))
            layout {
                if !title.isEmpty {
                    Text(title).hzParagraph(Self.inherit(part("title"), root), sizeClass)
                        .lineLimit(bar ? 1 : nil)
                        .padding(.horizontal, part("title").paddingX ?? 0)
                        .frame(maxWidth: part("title").grow == true ? .infinity : nil, alignment: .leading)
                }
                if !description.isEmpty {
                    Text(description).hzParagraph(Self.inherit(part("description"), root), sizeClass)
                }
                ChildrenView(tree: tree, node: node)
                if let actions = tree.slot("actions", of: node), !actions.children.isEmpty {
                    HStack(spacing: part("actions").gap ?? 0) { SlotView(tree: tree, node: node, name: "actions") }
                        .padding(.top, part("actions").paddingTop ?? 0)
                        .environment(\.hzInRow, true)
                        .environment(\.hzGhostInk, bar ? root.color : nil)
                        .layoutPriority(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if node[prop: "dismissible"]?.bool == true {
                Button { tree.fire(node.id, "dismiss") } label: {
                    HazelIcon(name: "close", size: (dismiss.size ?? 20) - 2 * (dismiss.paddingX ?? 0))
                        .frame(width: dismiss.size ?? 20, height: dismiss.size ?? 20)
                        .hzHitTarget()
                }
                .buttonStyle(.plain)
                .opacity(dismiss.opacity ?? 1)
                .accessibilityLabel("Dismiss")
            }
        }
        .foregroundStyle(root.color?.color ?? Color.primary)
        .hzBox(root)
        .hzBorder(root)
        .padding(.horizontal, root.marginX ?? 0)
        .accessibilityElement(children: .contain)
    }

    /// A text part with the root's text role and ink where it sets none (CSS inherits them).
    static func inherit(_ part: TesseraTheme.Style, _ root: TesseraTheme.Style) -> TesseraTheme.Style {
        var out = part
        out.text = part.text ?? root.text
        out.color = part.color ?? root.color
        return out
    }
}
