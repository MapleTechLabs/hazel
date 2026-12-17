import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). `ts:statTile`: the KPI tile
// (`web/primitives/content/statTile.ts`): its label (a `definition` opens in a popover from it), the
// value and its detail with the `chart` slot at the row's end, the delta (an arrow by `trend`, ink by
// `deltaTone`) and the comparison. Empty (no value): a dash, a dashed edge and the `action` slot.
// Loading: skeleton blocks. With `href` or a `press` handler the whole tile presses.
struct HzStatTile: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzInRow) private var inRow
    @Environment(\.openURL) private var openURL
    @State private var defining = false

    /// The value line's dash: an empty tile, or one with no value yet.
    static let dash = "\u{2014}"

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let options = node.options(["trend", "deltaTone"])
        let loading = node.flag("loading")
        let flags: Set<String> = loading ? ["loading"] : []
        let part = { (name: String?) in TesseraTheme.Recipes.statTile.style(part: name, options: options, flags: flags, sizeClass: sizeClass) }
        let root = part(nil)
        let value = node.string("value") ?? ""
        let empty = value.isEmpty && !loading
        let href = node.string("href").flatMap { $0.isEmpty ? nil : $0 }
        let pressable = href != nil || node.events.contains("press")
        let shape = RoundedRectangle(cornerRadius: root.radius ?? 12, style: .continuous)

        VStack(alignment: .leading, spacing: root.rowGap ?? 6) {
            labelView(part("label"), part("definition"), sizeClass)
            if loading {
                skeletons(part("skeleton"), part("skeletonLine"))
            } else {
                row(value: value, empty: empty, part: part, sizeClass: sizeClass)
                if !empty { footer(part, sizeClass) }
            }
        }
        .padding(.horizontal, root.paddingX ?? 0)
        .padding(.vertical, root.paddingY ?? 0)
        .frame(maxWidth: inRow ? nil : .infinity, alignment: .leading)
        .background(shape.fill(root.background?.color ?? .clear))
        .modifier(StatTileShadow(style: root, on: !empty))
        .overlay {
            shape.strokeBorder(
                root.borderColor?.color ?? .clear,
                style: StrokeStyle(lineWidth: root.borderWidth ?? 1, dash: empty ? [4, 3] : [])
            )
        }
        .contentShape(shape)
        .modifier(StatTilePress(on: pressable, link: href != nil, definition: node.string("definition")) { press(href) })
    }

    /// A press the view handles goes to the Model (only it navigates); else the `href` opens.
    private func press(_ href: String?) {
        if tree.handles(node.id, "press") {
            UISelectionFeedbackGenerator().selectionChanged()
            tree.fire(node.id, "press")
        } else if let href, let url = URL(string: href), url.scheme != nil {
            openURL(url)
        }
    }

    /// The label; with a definition, a button that shows it in a popover (the web's hover card).
    @ViewBuilder private func labelView(_ style: TesseraTheme.Style, _ card: TesseraTheme.Style, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        let label = Text(node.string("label") ?? "").hzText(style, sizeClass).lineLimit(1)
        if let definition = node.string("definition"), !definition.isEmpty {
            Button { defining = true } label: { label }
                .buttonStyle(.plain)
                .popover(isPresented: $defining) {
                    Text(definition)
                        .hzParagraph(card, sizeClass)
                        .foregroundStyle(card.color?.color ?? .primary)
                        .frame(width: 256, alignment: .leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, card.paddingX ?? 12)
                        .padding(.vertical, card.paddingY ?? 8)
                        .presentationCompactAdaptation(.popover)
                        .presentationBackground(card.background?.color ?? .clear)
                }
                .accessibilityHint(definition)
        } else {
            label
        }
    }

    /// The value and its detail, the `chart` slot at the row's end; an empty tile's `action` under them.
    private func row(value: String, empty: Bool, part: (String?) -> TesseraTheme.Style, sizeClass: TesseraTheme.SizeClass) -> some View {
        var valueStyle = part("value")
        if empty { valueStyle.color = TesseraTheme.Colors.mutedFg }
        let detail = node.string("detail") ?? ""
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .bottom, spacing: 16) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(empty ? Self.dash : value).hzText(valueStyle, sizeClass).lineLimit(1).fixedSize()
                    if !empty, !detail.isEmpty {
                        Text(detail).hzText(part("detail"), sizeClass).lineLimit(1)
                    }
                }
                .layoutPriority(1)
                if !empty, let chart = tree.slot("chart", of: node), !chart.children.isEmpty {
                    Spacer(minLength: 0)
                    // The chart takes what the value leaves, never more: it shrinks (and clips) rather
                    // than push past the tile's edge beside a long value.
                    HStack(spacing: 0) { SlotView(tree: tree, node: node, name: "chart") }
                        .environment(\.hzInRow, true)
                        .frame(minWidth: 0, alignment: .trailing)
                        .clipped()
                        .accessibilityHidden(true)
                }
            }
            if empty, let action = tree.slot("action", of: node), !action.children.isEmpty {
                SlotView(tree: tree, node: node, name: "action")
            }
        }
    }

    /// A footer part in the footer's text step and line box (CSS inherits them).
    static func inLine(_ part: TesseraTheme.Style, _ footer: TesseraTheme.Style) -> TesseraTheme.Style {
        var out = part
        out.text = part.text ?? footer.text
        out.leading = part.leading ?? footer.leading
        return out
    }

    /// The delta (an arrow up or down, then the text) and the comparison, on one line.
    @ViewBuilder private func footer(_ part: (String?) -> TesseraTheme.Style, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        let delta = node.string("delta") ?? "", comparison = node.string("comparison") ?? ""
        if !delta.isEmpty || !comparison.isEmpty {
            let footer = part("footer")
            let deltaStyle = Self.inLine(part("delta"), footer), comparisonStyle = Self.inLine(part("comparison"), footer)
            let trend = node.string("trend") ?? "none"
            HStack(spacing: footer.gap ?? 6) {
                if !delta.isEmpty {
                    HStack(spacing: deltaStyle.gap ?? 2) {
                        if trend == "up" || trend == "down" {
                            HazelIcon(name: "arrow-up", size: 14)
                                .rotationEffect(.degrees(trend == "down" ? 180 : 0))
                        }
                        Text(delta).hzText(deltaStyle, sizeClass).lineLimit(1).fixedSize()
                    }
                    .foregroundStyle(deltaStyle.color?.color ?? .secondary)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(trend == "up" ? "Up \(delta)" : trend == "down" ? "Down \(delta)" : delta)
                }
                if !comparison.isEmpty {
                    Text(comparison).hzText(comparisonStyle, sizeClass).lineLimit(1)
                }
            }
        }
    }

    /// Loading: the value and trend blocks on a row, then a line, pulsing (`skeletonPulse`).
    private func skeletons(_ block: TesseraTheme.Style, _ line: TesseraTheme.Style) -> some View {
        let fill = block.background?.color ?? .clear
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .bottom) {
                RoundedRectangle(cornerRadius: block.radius ?? 6).fill(fill).frame(width: 96, height: 32)
                Spacer(minLength: 0)
                RoundedRectangle(cornerRadius: TesseraTheme.radius["sm"] ?? 4).fill(fill).frame(width: 80, height: 16)
            }
            .hzLoop("statTile", part: "skeleton")
            RoundedRectangle(cornerRadius: line.radius ?? 4).fill(line.background?.color ?? .clear).frame(width: 144, height: 16)
                .hzLoop("statTile", part: "skeletonLine")
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading")
    }
}

/// A pressable tile: a tap anywhere outside its own controls presses it, and VoiceOver reads it as one
/// link (the label, value, delta and comparison) with the definition as its hint.
private struct StatTilePress: ViewModifier {
    let on: Bool
    let link: Bool
    let definition: String?
    let action: () -> Void

    func body(content: Content) -> some View {
        if on {
            content
                .onTapGesture(perform: action)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(link ? .isLink : .isButton)
                .accessibilityHint(definition ?? "")
                .accessibilityAction { action() }
        } else {
            content.accessibilityElement(children: .contain)
        }
    }
}

/// The tile's raised shadow (`xs`), dropped on an empty tile as the web does.
private struct StatTileShadow: ViewModifier {
    let style: TesseraTheme.Style
    let on: Bool

    func body(content: Content) -> some View {
        if on { content.hzShadow(style) } else { content }
    }
}
