import SwiftUI
import UIKit

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). A centred column: an illustration or an
// icon tile, the title, a description, then the `action` slot.
struct HzEmptyState: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let recipe = HazelControlStyles.emptyState
        let illustration = node[prop: "illustration"]?.string
        let options = illustration.map { ["illustration": $0] } ?? [:]
        let part = { (name: String?) in recipe.style(part: name, options: options, sizeClass: sizeClass) }
        let root = part(nil), tile = part("tile"), icon = part("icon"), content = part("content")
        let title = part("title"), description = part("description"), picture = part("illustration")
        let descriptionText = node[prop: "description"]?.string ?? ""
        VStack(alignment: .center, spacing: root.rowGap ?? 0) {
            if let illustration, illustration != "none" {
                Illustration(name: illustration, size: picture.size)
                    .clipShape(RoundedRectangle(cornerRadius: picture.radius ?? 0, style: .continuous))
                    .opacity(picture.opacity ?? 1)
                    .padding(.bottom, picture.marginBottom ?? 0)
            }
            if let name = node[prop: "icon"]?.string {
                HazelIcon(name: name, size: icon.size ?? 24)
                    .foregroundStyle(tile.color?.color ?? Color.secondary)
                    .frame(width: tile.size ?? 48, height: tile.size ?? 48)
                    .hzBox(tile)
                    .hzBorder(tile)
                    .padding(.bottom, tile.marginBottom ?? 0)
                    .accessibilityHidden(true)
            }
            // Centred by the recipe's `textAlign`, else as the web's empty state draws it.
            Text(node[prop: "title"]?.string ?? "")
                .multilineTextAlignment(.center)
                .hzParagraph(Self.centred(title, root), sizeClass)
                .accessibilityAddTraits(.isHeader)
            if !descriptionText.isEmpty {
                Text(descriptionText)
                    .multilineTextAlignment(.center)
                    .hzParagraph(Self.centred(description, root), sizeClass)
                    .frame(maxWidth: 384)
                    .padding(.bottom, description.marginBottom ?? 0)
            }
            if tree.slot("action", of: node) != nil {
                HStack(alignment: .center, spacing: content.gap ?? 0) {
                    SlotView(tree: tree, node: node, name: "action")
                }
                .environment(\.hzInRow, true)
            }
        }
        .padding(.vertical, root.paddingY ?? 0)
        // `fill`: the whole space it is given, its column centred in it (a chat's empty list over
        // its composer).
        .frame(maxWidth: .infinity, maxHeight: root.fill == true ? .infinity : nil)
    }

    /// A text part with the root's `textAlign` when the part sets none (CSS inherits it).
    static func centred(_ part: HazelStyle, _ root: HazelStyle) -> HazelStyle {
        var out = part
        out.textAlign = part.textAlign ?? root.textAlign ?? .center
        return out
    }
}

/// An `emptyIllustrations` picture from HazelUI's resources (`Resources/Illustrations`, copied from the
/// web app's `public/images` by `scripts/export-icons.ts`), over the muted fill. Square, the recipe's
/// `size` wide, at most 384pt, its edges dissolving through its mask as the web's do.
private struct Illustration: View {
    let name: String
    let size: CGFloat?

    @MainActor private static var cache: [String: UIImage] = [:]

    @MainActor static func image(_ name: String) -> UIImage? {
        if let hit = cache[name] { return hit }
        let url = Bundle.module.url(forResource: name, withExtension: "webp", subdirectory: "Illustrations")
        let image = url.flatMap { UIImage(contentsOfFile: $0.path) }
        cache[name] = image
        return image
    }

    var body: some View {
        let image = Self.image(name)
        TesseraTheme.resolvedColor(TesseraTheme.Colors.muted).color
            .overlay { if let image { Image(uiImage: image).resizable().scaledToFill() } }
            .aspectRatio(1, contentMode: .fit)
            .modifier(Dissolve(mask: Self.image("\(name).mask")))
            .frame(maxWidth: min(size ?? 384, 384))
            .accessibilityLabel(name == "squirrel" ? "A squirrel gazing at the ocean" : "")
    }
}

/// The web's `mask-size: 110% 90%; mask-position: center`: the mask's alpha stretched over the
/// picture, a tenth wider and a tenth shorter than it. Without a mask the picture is whole.
private struct Dissolve: ViewModifier {
    let mask: UIImage?

    func body(content: Content) -> some View {
        if let mask {
            content.mask { Image(uiImage: mask).resizable().scaleEffect(x: 1.1, y: 0.9) }
        } else {
            content
        }
    }
}
