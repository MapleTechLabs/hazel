import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). `row`: avatars overlapping by their
// recipe's bleed, each ringed in the background colour, then `+N` for the rest. `pair`: the first two
// at 28pt in a medium avatar's box, top left and bottom right, cut out by a 2pt ring (today's group
// DM mark).
struct HzAvatarStack: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let recipe = HazelControlStyles.avatarStack
        let children = recipe.style(part: "children", sizeClass: sizeClass)
        if node[prop: "layout"]?.string == "pair" {
            pair(children, sizeClass)
        } else {
            row(recipe, children, sizeClass)
        }
    }

    private func row(_ recipe: HazelStyleSheet, _ children: HazelStyle, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        let overflow = recipe.style(part: "overflow", sizeClass: sizeClass)
        let count = Int(node[prop: "overflow"]?.number ?? 0)
        let bleed = children.bleedX ?? 0
        return HStack(alignment: .center, spacing: 0) {
            ChildrenView(tree: tree, node: node)
                .padding(.horizontal, -bleed)
                .environment(\.hzAvatarRing, children.ring?.color.themedColor())
            if count > 0 {
                Text("+\(count)")
                    .lineLimit(1)
                    .fixedSize()
                    .hzText(overflow, sizeClass)
                    .padding(.leading, overflow.paddingStart ?? 0)
                    .accessibilityLabel("\(count) more")
            }
        }
        .environment(\.hzInRow, true)
        .fixedSize()
    }

    /// The web's pair: a `medium` avatar's box holding two 28pt (`space-7`) `rounded-xl` avatars.
    private func pair(_ children: HazelStyle, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        let ids = node.children.filter { tree.node($0)?.tag == "ts:avatar" }.prefix(2)
        let box = HazelControlStyles.avatar.style(options: ["size": "medium"], sizeClass: sizeClass).size ?? 40
        let side = TesseraTheme.space("7")
        return ZStack(alignment: .topLeading) {
            ForEach(Array(ids.enumerated()), id: \.element) { index, id in
                if let child = tree.node(id) {
                    NodeView(tree: tree, node: child)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: index == 0 ? .topLeading : .bottomTrailing)
                }
            }
        }
        .frame(width: box, height: box)
        .environment(\.hzAvatarSide, side)
        .environment(\.hzAvatarRadius, TesseraTheme.resolvedRadius("xl"))
        .environment(\.hzAvatarRing, children.ring?.color.themedColor())
        .environment(\.hzAvatarCutout, 2)
        .accessibilityElement(children: .combine)
    }
}
