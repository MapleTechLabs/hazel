import SwiftUI

// Owned by lane S4 (`docs/hazel-ui.md`, "Phase 2: lanes"). `ts:disclosure`: a `DisclosureGroup` whose
// expansion is the view's `open` (`web/primitives/structure/disclosure.ts`): a tap on the header raises
// `toggle {open}` and the view decides. The header is the chevron (turned a quarter when open), the
// title and subtitle; with an `icon` (the thought line) the glyph leads and the chevron trails. The
// `trailing` slot ends the header's line; the children show under it while open. `running` lights the
// glyph and breathes the title; `danger` is a failed step's ink.
struct HzDisclosure: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzInRow) private var inRow

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let open = node.flag("open"), running = node.flag("running")
        let flags = Set([open ? "open" : nil, running ? "running" : nil].compactMap { $0 })
        let options = node.options(["tone"])
        let part = { (name: String?) in
            TesseraTheme.Recipes.disclosure.style(part: name, options: options, flags: flags, sizeClass: sizeClass)
        }
        let tree = tree, id = node.id
        let expanded = Binding(
            get: { open },
            set: { next in
                UISelectionFeedbackGenerator().selectionChanged()
                tree.fire(id, "toggle", ["open": .bool(next)])
            }
        )
        DisclosureGroup(isExpanded: expanded) {
            ChildrenView(tree: tree, node: node)
                .frame(maxWidth: .infinity, alignment: .leading)
        } label: {
            EmptyView()
        }
        .disclosureGroupStyle(HzDisclosureStyle(
            title: node.string("title") ?? "",
            subtitle: node.string("subtitle") ?? "",
            icon: node.string("icon"),
            running: running,
            root: part(nil), header: part("header"), iconStyle: part("icon"), chevron: part("chevron"),
            titleStyle: part("title"), subtitleStyle: part("subtitle"), trailingStyle: part("trailing"),
            trailing: tree.slot("trailing", of: node).flatMap { $0.children.isEmpty ? nil : AnyView(SlotView(tree: tree, node: node, name: "trailing")) },
            sizeClass: sizeClass
        ))
        .hzFillWidth(!inRow)
    }
}

/// The header and body as the recipe draws them; the expansion animates (the chevron's quarter turn
/// and the body's reveal) unless Reduce Motion is on.
private struct HzDisclosureStyle: DisclosureGroupStyle {
    let title: String
    let subtitle: String
    let icon: String?
    let running: Bool
    let root: TesseraTheme.Style
    let header: TesseraTheme.Style
    let iconStyle: TesseraTheme.Style
    let chevron: TesseraTheme.Style
    let titleStyle: TesseraTheme.Style
    let subtitleStyle: TesseraTheme.Style
    let trailingStyle: TesseraTheme.Style
    let trailing: AnyView?
    let sizeClass: TesseraTheme.SizeClass

    func makeBody(configuration: Configuration) -> some View {
        DisclosureBody(style: self, configuration: configuration)
    }
}

private struct DisclosureBody: View {
    let style: HzDisclosureStyle
    let configuration: DisclosureGroupStyleConfiguration
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let s = style
        let open = configuration.isExpanded
        VStack(alignment: .leading, spacing: s.root.rowGap ?? 8) {
            HStack(spacing: s.root.gap ?? 8) {
                Button {
                    withAnimation(controlAnimation(s.chevron, reduceMotion: reduceMotion)) {
                        configuration.isExpanded.toggle()
                    }
                } label: {
                    headerLabel(open)
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(s.subtitle.isEmpty ? s.title : "\(s.title), \(s.subtitle)")
                .accessibilityValue(s.running ? "In progress, \(open ? "expanded" : "collapsed")" : open ? "Expanded" : "Collapsed")
                .accessibilityHint(open ? "Collapses the details." : "Expands the details.")
                if let trailing = s.trailing {
                    Spacer(minLength: 0)
                    HStack(spacing: s.trailingStyle.gap ?? 4) { trailing }
                        .environment(\.hzInRow, true)
                }
            }
            if open {
                configuration.content
                    .transition(.opacity)
            }
        }
        .animation(controlAnimation(s.header, reduceMotion: reduceMotion), value: open)
    }

    private func headerLabel(_ open: Bool) -> some View {
        let s = style
        let ink = s.header.color?.color ?? .secondary
        let titleText = HzBanner.inherit(s.titleStyle, s.header)
        let subtitleText = HzBanner.inherit(s.subtitleStyle, s.header)
        let chevron = HazelIcon(name: "chevron-right", size: s.chevron.size ?? 12)
            .rotationEffect(.degrees(open ? 90 : 0))
            .opacity(s.chevron.opacity ?? 1)
        return HStack(spacing: s.header.gap ?? 6) {
            if let icon = s.icon {
                HazelIcon(name: icon, size: s.iconStyle.size ?? 14)
                    .opacity(s.iconStyle.opacity ?? 1)
            } else {
                chevron
            }
            Text(s.title).hzText(titleText, s.sizeClass).lineLimit(1)
                .hzLoop("disclosure", part: "title", running: s.running)
            if !s.subtitle.isEmpty {
                Text(s.subtitle).hzText(subtitleText, s.sizeClass).lineLimit(1)
                    .opacity(s.subtitleStyle.opacity ?? 1)
            }
            if s.icon != nil { chevron }
        }
        .foregroundStyle(ink)
        // A 44pt target around the caption-sized header.
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .padding(.vertical, -14)
    }
}
