import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). The kit's `iconTile` (`md`): the recipe's
// glyph, or the `image` in its place, on its tinted, bordered square, per `tone`. Decoration, hidden
// from assistive technology; with `press` a button named by `label`. Size `fill` is a square as wide
// as its cell (a grid of custom emojis), dimming while pressed as the people strip's tiles.
struct HzIconTile: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let options = node.options(["tone", "size"])
        let recipe = TesseraTheme.Recipes.iconTile
        let root = recipe.style(options: options, sizeClass: sizeClass)
        let icon = recipe.style(part: "icon", options: options, sizeClass: sizeClass)
        let fills = options["size"] == "fill"
        let pressable = node.events.contains("press")
        // The regular tile's picture is a step over its glyph (`sourceMark` `md`), as the web's.
        let picture = options["size"] == nil || options["size"] == "regular" ? TesseraTheme.space["6"] ?? 24 : icon.size ?? 24
        let tile = face(root: root, icon: icon, picture: picture, fills: fills)
        if pressable {
            let tree = tree, id = node.id
            Button { tree.fire(id, "press") } label: { tile }
                .buttonStyle(TilePress())
                .accessibilityLabel(node[prop: "label"]?.string ?? "")
        } else {
            tile.accessibilityHidden(true)
        }
    }

    @ViewBuilder private func face(root: TesseraTheme.Style, icon: TesseraTheme.Style, picture: CGFloat, fills: Bool) -> some View {
        let box: TesseraTheme.Style = { var style = root; style.fill = nil; return style }()
        let mark = Group {
            if let src = node[prop: "image"]?.string {
                Picture(src: src, fit: true)
                    .frame(width: picture, height: picture)
                    .clipShape(RoundedRectangle(cornerRadius: icon.radius ?? 0, style: .continuous))
            } else {
                HazelIcon(name: node[prop: "name"]?.string ?? "", size: icon.size)
                    .foregroundStyle(root.color?.color ?? Color.primary)
            }
        }
        if fills {
            mark
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .aspectRatio(1, contentMode: .fit)
                .hzBox(box)
                .hzBorder(root)
        } else {
            let side = root.size ?? 40
            mark
                .frame(width: side, height: side)
                .hzBox(root)
                .hzBorder(root)
        }
    }
}

/// The web's `active:opacity-60` over the `micro` duration.
private struct TilePress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { TilePressFace(configuration: configuration) }
}

private struct TilePressFace: View {
    let configuration: ButtonStyleConfiguration
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.6 : 1)
            .animation(controlAnimation(TesseraTheme.duration["micro"], ease: "standard", reduceMotion: reduceMotion), value: configuration.isPressed)
    }
}
