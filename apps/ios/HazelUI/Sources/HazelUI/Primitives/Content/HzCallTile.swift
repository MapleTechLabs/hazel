import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). `ts:callTile`: one tile of a call
// (`web/primitives/content/callTile.ts`). Its children stand in for a picture (an avatar), centred; the
// `media` slot is the picture, over them once `video` says there is one. The name chip sits in the
// bottom leading corner, the `marks` in the bottom trailing one, the `actions` in the top trailing one
// (always shown: a phone has no hover). The speaking ring is drawn inside the tile's edge, over the
// picture; it comes at once and leaves after a hold, as the web's does. A tile nothing else sizes is
// 16:9; a small one (a strip's, under 14rem) drops its `detail` and lifts the stand-in to its top.
// With a `press` handler the tile presses (the strip's "show this one large").
struct HzCallTile: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    /// The web's container query: below this width a tile is a small one.
    static let smallWidth: CGFloat = 224

    var body: some View {
        let _ = RenderCounter.record(node.id)
        CallTileBox {
            CallTileFace(tree: tree, node: node, sizeClass: TesseraTheme.SizeClass(horizontal))
        }
    }

    /// What VoiceOver says for the tile: its name, then its detail.
    static func label(_ name: String, _ detail: String) -> String {
        [name, detail].filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

/// The tile's box: the size it is offered, and 16:9 of its width where nothing gives it a height.
private struct CallTileBox: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 240
        return CGSize(width: width, height: proposal.height ?? (width * 9 / 16).rounded())
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for subview in subviews {
            subview.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
        }
    }
}

private struct CallTileFace: View {
    let tree: Tree
    let node: Node
    let sizeClass: TesseraTheme.SizeClass
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let options = node.options(["kind"])
        let speaking = node.flag("speaking"), video = node.flag("video")
        let flags: Set<String> = Set([speaking ? "speaking" : nil, video ? "video" : nil].compactMap { $0 })
        let part = { (name: String?) in TesseraTheme.Recipes.callTile.style(part: name, options: options, flags: flags, sizeClass: sizeClass) }
        let root = part(nil)
        let shape = RoundedRectangle(cornerRadius: root.radius ?? 12, style: .continuous)
        let name = node.string("label") ?? "", detail = node.string("detail") ?? ""
        let media = tree.slot("media", of: node).map { !$0.children.isEmpty } ?? false
        let hasMarks = tree.slot("marks", of: node).map { !$0.children.isEmpty } ?? false
        let hasActions = tree.slot("actions", of: node).map { !$0.children.isEmpty } ?? false
        let pressable = node.events.contains("press")

        GeometryReader { geo in
            let small = geo.size.width < HzCallTile.smallWidth
            let corner: CGFloat = small ? (TesseraTheme.space["1"] ?? 4) : (TesseraTheme.space["2"] ?? 8)
            ZStack {
                shape.fill(root.background?.color ?? .clear)
                // The stand-in (an avatar): centred, or at a small tile's top over its name.
                VStack(spacing: 0) { ChildrenView(tree: tree, node: node) }
                    .padding(.top, small ? (TesseraTheme.space["1.5"] ?? 6) : 0)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: small ? .top : .center)
                    .opacity(video && media ? 0 : 1)
                if video && media {
                    // The picture is the tile's whole box; a shared screen is never cropped. An
                    // extension's placeholder inset is dropped there, as the web's `margin: 0`.
                    ZStack { SlotView(tree: tree, node: node, name: "media") }
                        .environment(\.hzScreenFills, true)
                        .frame(width: geo.size.width, height: geo.size.height)
                        .clipped()
                }
            }
            .foregroundStyle(root.color?.color ?? .primary)
            .clipShape(shape)
            .overlay(alignment: .bottomLeading) {
                if !name.isEmpty {
                    // The chip leaves room for the marks beside it (the web's `100% - space-16`).
                    let reserve = hasMarks ? (TesseraTheme.space["16"] ?? 64) : 2 * corner
                    CallTileLabel(name: name, detail: small ? "" : detail, part: part, sizeClass: sizeClass)
                        .frame(maxWidth: max(0, geo.size.width - reserve), alignment: .leading)
                        .padding([.leading, .bottom], corner)
                        .accessibilityHidden(true)
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if hasMarks {
                    let marks = part("marks")
                    HStack(spacing: marks.gap ?? 4) { SlotView(tree: tree, node: node, name: "marks") }
                        .environment(\.hzIconSize, TesseraTheme.space["3.5"] ?? 14)
                        .environment(\.hzInRow, true)
                        .foregroundStyle(marks.color?.color ?? .secondary)
                        .padding(.horizontal, marks.paddingX ?? 6)
                        .padding(.vertical, marks.paddingY ?? 4)
                        .background(RoundedRectangle(cornerRadius: marks.radius ?? 6, style: .continuous)
                            .fill(marks.background?.color ?? .clear))
                        .hzShadow(marks)
                        .padding([.trailing, .bottom], corner)
                }
            }
            .overlay(alignment: .topTrailing) {
                if hasActions {
                    let actions = part("actions")
                    HStack(spacing: actions.gap ?? 2) { SlotView(tree: tree, node: node, name: "actions") }
                        .environment(\.hzInRow, true)
                        .padding(.horizontal, actions.paddingX ?? 2)
                        .padding(.vertical, actions.paddingY ?? 2)
                        .background(RoundedRectangle(cornerRadius: actions.radius ?? 8, style: .continuous)
                            .fill(actions.background?.color ?? .clear))
                        .hzShadow(actions)
                        .padding([.trailing, .top], corner)
                }
            }
            .overlay {
                // The ring: inside the edge, over the picture; quick to come, slower to go after a hold.
                shape.strokeBorder(TesseraTheme.Colors.success.color, lineWidth: 2)
                    .opacity(speaking ? 1 : 0)
                    .animation(ringAnimation(speaking), value: speaking)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
        .contentShape(shape)
        .modifier(CallTilePress(
            on: pressable,
            label: HzCallTile.label(name, detail),
            speaking: speaking
        ) {
            UISelectionFeedbackGenerator().selectionChanged()
            tree.fire(node.id, "press")
        })
    }

    private func ringAnimation(_ on: Bool) -> Animation? {
        if HazelMotion.reduced(reduceMotion) { return nil }
        let fast = TesseraTheme.duration["fast"] ?? 0.15, slow = TesseraTheme.duration["slow"] ?? 0.3
        return on ? .easeOut(duration: fast) : .easeOut(duration: slow).delay(fast)
    }
}

/// The name chip: the name (bold), then the detail in muted ink, which gives way first.
private struct CallTileLabel: View {
    let name: String
    let detail: String
    let part: (String?) -> TesseraTheme.Style
    let sizeClass: TesseraTheme.SizeClass

    var body: some View {
        let label = part("label")
        let nameStyle = Self.inLabel(part("name"), label), detailStyle = Self.inLabel(part("detail"), label)
        HStack(spacing: label.gap ?? 6) {
            Text(verbatim: name).hzText(nameStyle, sizeClass).lineLimit(1).truncationMode(.tail)
                .layoutPriority(1)
            if !detail.isEmpty {
                Text(verbatim: detail).hzText(detailStyle, sizeClass).lineLimit(1).truncationMode(.tail)
            }
        }
        .padding(.horizontal, label.paddingX ?? 8)
        .padding(.vertical, label.paddingY ?? 4)
        .background(RoundedRectangle(cornerRadius: label.radius ?? 6, style: .continuous)
            .fill(label.background?.color ?? .clear))
        .hzShadow(label)
    }

    /// A chip part in the chip's text step and ink (CSS inherits them).
    static func inLabel(_ part: TesseraTheme.Style, _ label: TesseraTheme.Style) -> TesseraTheme.Style {
        var out = part
        out.text = part.text ?? label.text
        out.leading = part.leading ?? label.leading
        out.color = part.color ?? label.color
        return out
    }
}

/// The tile as VoiceOver reads it: one group named by its name and detail, speaking as its value, its
/// marks and actions inside; a pressable tile is a button, pressed by a tap anywhere off its actions.
private struct CallTilePress: ViewModifier {
    let on: Bool
    let label: String
    let speaking: Bool
    let action: () -> Void

    func body(content: Content) -> some View {
        if on {
            content
                .onTapGesture(perform: action)
                .accessibilityElement(children: .contain)
                .accessibilityLabel(label)
                .accessibilityValue(speaking ? "Speaking" : "")
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { action() }
        } else {
            content
                .accessibilityElement(children: .contain)
                .accessibilityLabel(label)
                .accessibilityValue(speaking ? "Speaking" : "")
        }
    }
}
