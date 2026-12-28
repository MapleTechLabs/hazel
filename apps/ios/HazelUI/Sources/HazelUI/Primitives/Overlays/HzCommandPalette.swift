import SwiftUI
import UIKit

// Owned by lane S3. `ts:commandPalette` on iOS: a system sheet (large, with its grabber; a form sheet
// on a wide screen) holding the query field over the screen's grouped results, drawn from the recipe.
// The screen filters; the palette keeps the highlight, reports the pick and the query.
//
// - `query` is a controlled text (the revision pair, `TextRevisions`): each edit raises `change`.
// - A tap on a result, or Return on the highlighted one, raises `select {id}`. Typing highlights the
//   first result, the arrow keys (a hardware keyboard) move the highlight, as the web's.
// - Escape clears the query, then raises `dismiss`; so do Cancel, a swipe down and the scrim.
// - `loading` swaps the search glyph for a spinner; no results shows `empty`.
// - With a `title` it is a form page: a header with Back (`back`, when handled) over its children.
// - `focus` focuses the field. Key hints (`shortcut`) are the wide web's only and are not drawn.
// In place (a snapshot, a gallery case) it draws the panel over the scrim, rising in (`riseIn`).
struct HzCommandPalette: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    /// The web's `min(100% - 2rem, 32rem)` panel on a wide screen.
    private static let regularWidth: CGFloat = 512

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let panel = HazelControlStyles.commandPalette.style(part: "panel", sizeClass: sizeClass)
        let open = node.flag("open")
        if node.overlayInPlace {
            if open {
                PaletteBody(tree: tree, node: node, sizeClass: sizeClass, presented: false)
                    .hzOverlayPanel(panel)
                    .hzEnter("commandPalette", part: "panel", sizeClass: sizeClass)
                    .frame(maxWidth: Self.regularWidth)
                    .padding(TesseraTheme.space("6"))
                    .frame(maxWidth: .infinity)
                    .hzOverlayScrim("commandPalette", sizeClass)
            }
        } else {
            Color.clear.frame(width: 0, height: 0)
                .sheet(isPresented: overlayDismissBinding(tree, node, open)) {
                    PaletteBody(tree: tree, node: node, sizeClass: sizeClass, presented: true)
                        .presentationDetents([.large])
                        .presentationSizing(.form)
                        .presentationDragIndicator(.visible)
                        .presentationBackground(panel.background?.color ?? TesseraTheme.resolvedColor(TesseraTheme.Colors.overlay).color)
                }
        }
    }
}

/// One result, from `PaletteItem` (`content.ts`).
private struct PaletteItem: Decodable, Equatable {
    var id: String
    var label: String
    var description: String?
    var icon: String?
    var face: Face?
    var shortcut: String?

    struct Face: Decodable, Equatable {
        var name: String
        var initials: String
        var src: String?
        var presence: String?
    }
}

private struct PaletteGroup: Decodable, Equatable {
    var title: String?
    var items: [PaletteItem]

    static func decode(_ value: JSONValue?) -> [PaletteGroup] {
        ((try? value?.decode([PaletteGroup].self)) ?? []).filter { !$0.items.isEmpty }
    }
}

/// The panel's two pages: the field over the results, or a form page's header over its children.
private struct PaletteBody: View {
    let tree: Tree
    let node: Node
    let sizeClass: TesseraTheme.SizeClass
    /// In a sheet: the results scroll and the field takes focus as it opens.
    let presented: Bool

    @State private var input = RevisionedText()
    @FocusState private var focused: Bool
    @State private var highlighted: String?

    private var recipe: HazelStyleSheet { HazelControlStyles.commandPalette }
    private func style(_ part: String) -> HazelStyle { recipe.style(part: part, sizeClass: sizeClass) }

    var body: some View {
        let formPage = node.overlayText("title") != nil
        let groups = PaletteGroup.decode(node[prop: "groups"])
        VStack(alignment: .leading, spacing: 0) {
            if formPage {
                header
                scrolling { content }
            } else {
                field
                scrolling { results(groups) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .foregroundStyle((style("panel").color ?? .token(TesseraTheme.Colors.fg)).color)
        .onAppear { input.attach(tree, node) }
        .onChange(of: node.props["query"], initial: true) { _, value in
            input.attach(tree, node)
            input.receive(value)
            // The screen answered the query: its results are this draw's, so the first one is live.
            if highlighted == nil, !input.text.isEmpty { highlighted = groups.flatMap(\.items).first?.id }
        }
        .onChange(of: groups.flatMap(\.items).map(\.id)) { _, ids in
            // The same item while it is still there; else the first one when there is a query.
            if let highlighted, ids.contains(highlighted) { return }
            highlighted = input.text.isEmpty ? nil : ids.first
        }
        .task {
            guard presented, !formPage else { return }
            // After the sheet's own presentation, so the keyboard rises with it.
            try? await Task.sleep(for: .milliseconds(250))
            focused = true
        }
        .hazelCommands(tree, node) { name, _ in
            guard name == .focus else { throw CommandError("ts:commandPalette does not handle \(name.rawValue)") }
            focused = true
            return .null
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(node.overlayText("title") ?? "Command Menu")
        .accessibilityAddTraits(.isModal)
    }

    @ViewBuilder private func scrolling(@ViewBuilder _ content: () -> some View) -> some View {
        if presented {
            ScrollView { content() }
                .scrollDismissesKeyboard(.interactively)
        } else {
            content()
        }
    }

    // MARK: list page

    private var field: some View {
        let field = style("field"), icon = style("fieldIcon"), text = style("input")
        let placeholder = node.overlayText("placeholder") ?? "Search"
        let items = PaletteGroup.decode(node[prop: "groups"]).flatMap(\.items)
        return HStack(spacing: 0) {
            Group {
                if node.flag("loading") {
                    ProgressView().controlSize(.small).accessibilityLabel("Loading")
                } else {
                    HazelIcon(name: "search", size: icon.size)
                        .foregroundStyle((icon.color ?? .token(TesseraTheme.Colors.muted_fg)).color)
                        .accessibilityHidden(true)
                }
            }
            .frame(width: icon.size ?? 20, height: icon.size ?? 20)
            TextField(text: Binding(get: { input.text }, set: { next in
                input.type(next)
                // Nothing to run until the screen answers this query: Return would pick the last
                // query's first hit. The answer's draw highlights its own first (`onChange` of `query`).
                highlighted = nil
            }), prompt: Text(placeholder).foregroundStyle(TesseraTheme.resolvedColor(TesseraTheme.Colors.muted_fg).color)) {
                Text("Quick search")
            }
            .font(text.font(sizeClass))
            .foregroundStyle((text.color ?? .token(TesseraTheme.Colors.fg)).color)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.go)
            .focused($focused)
            .padding(.horizontal, text.paddingX ?? 0)
            .padding(.vertical, text.paddingY ?? 0)
            .frame(maxWidth: .infinity, minHeight: TableMetrics.target)
            .onSubmit {
                if let highlighted { tree.fire(node.id, "select", ["id": .string(highlighted)]) }
                focused = true
            }
            .onKeyPress(.downArrow) { step(1, items); return .handled }
            .onKeyPress(.upArrow) { step(-1, items); return .handled }
            .onKeyPress(.escape) {
                if input.text.isEmpty { tree.fire(node.id, "dismiss") } else { input.type(""); highlighted = nil }
                return .handled
            }
            // The system's own way out of a search (Escape's on the wide web).
            Button("Cancel") { tree.fire(node.id, "dismiss") }
                .buttonStyle(.plain)
                .font(style("itemDescription").font(sizeClass))
                .foregroundStyle(TesseraTheme.resolvedColor(TesseraTheme.Colors.muted_fg).color)
                .frame(minHeight: TableMetrics.target)
                .padding(.leading, TesseraTheme.space("1"))
        }
        .padding(.horizontal, field.paddingX ?? 0)
        .padding(.vertical, field.paddingY ?? 0)
        .overlay(alignment: .bottom) {
            Rectangle().fill((field.divider ?? .token(TesseraTheme.Colors.border)).color).frame(height: 1)
        }
    }

    /// A wrapping step through every result (a hardware keyboard's arrows).
    private func step(_ direction: Int, _ items: [PaletteItem]) {
        guard !items.isEmpty else { return }
        let at = items.firstIndex { $0.id == highlighted }
        let next = at.map { ($0 + direction + items.count) % items.count } ?? (direction > 0 ? 0 : items.count - 1)
        highlighted = items[next].id
    }

    @ViewBuilder private func results(_ groups: [PaletteGroup]) -> some View {
        let results = style("results")
        let loading = node.flag("loading")
        VStack(alignment: .leading, spacing: results.rowGap ?? 0) {
            ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                VStack(alignment: .leading, spacing: style("group").rowGap ?? 0) {
                    if let title = group.title {
                        let heading = style("groupTitle")
                        Text(title).lineLimit(1).hzText(heading, sizeClass)
                            .padding(.horizontal, heading.paddingX ?? 0)
                            .padding(.bottom, heading.marginBottom ?? 0)
                            .accessibilityAddTraits(.isHeader)
                    }
                    ForEach(group.items, id: \.id) { item in
                        PaletteRow(item: item, highlighted: item.id == highlighted, sizeClass: sizeClass) {
                            tree.fire(node.id, "select", ["id": .string(item.id)])
                        }
                    }
                }
            }
            if groups.isEmpty, !loading {
                let empty = style("empty")
                Text(node.overlayText("empty") ?? "No results found.")
                    .hzText(empty, sizeClass)
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, empty.paddingX ?? 0)
                    .padding(.vertical, empty.paddingY ?? 0)
            }
        }
        .padding(.horizontal, results.paddingX ?? 0)
        .padding(.vertical, results.paddingY ?? 0)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: form page

    private var header: some View {
        let header = style("header"), back = style("back"), title = style("title")
        return HStack(spacing: header.gap ?? 0) {
            if tree.handles(node.id, "back") {
                Button { tree.fire(node.id, "back") } label: {
                    HazelIcon(name: "chevron-left", size: TesseraTheme.space("4"))
                        .foregroundStyle((back.color ?? .token(TesseraTheme.Colors.muted_fg)).color)
                        .frame(width: back.size ?? 24, height: back.size ?? 24)
                        .contentShape(Rectangle().inset(by: -((TableMetrics.target - (back.size ?? 24)) / 2)))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
            }
            Text(node.overlayText("title") ?? "").lineLimit(1).hzText(title, sizeClass)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
            OverlayCloseButton(style: back.merged(HazelStyle(size: TesseraTheme.space("4"))), label: "Close") {
                tree.fire(node.id, "dismiss")
            }
            .frame(minWidth: TableMetrics.target, minHeight: TableMetrics.target)
        }
        .padding(.horizontal, header.paddingX ?? 0)
        .padding(.vertical, max(0, (header.paddingY ?? 0) - (TableMetrics.target - (back.size ?? 24)) / 2))
        .overlay(alignment: .bottom) {
            Rectangle().fill((header.divider ?? .token(TesseraTheme.Colors.border)).color).frame(height: 1)
        }
    }

    private var content: some View {
        let content = style("content")
        return VStack(alignment: .leading, spacing: content.rowGap ?? 0) {
            ChildrenView(tree: tree, node: node).frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, content.paddingX ?? 0)
        .padding(.vertical, content.paddingY ?? 0)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One result: its icon or face, the label, the description at the end (under it when the two do not
/// fit on one line, so neither hides the other); washed while highlighted or
/// pressed. At least 44pt tall.
private struct PaletteRow: View {
    let item: PaletteItem
    let highlighted: Bool
    let sizeClass: TesseraTheme.SizeClass
    let select: () -> Void

    var body: some View {
        Button(action: select) { EmptyView() }
            .buttonStyle(PressStyle { pressed in face(pressed: pressed) })
            .accessibilityLabel(item.label)
            .accessibilityHint(item.description ?? "")
            .accessibilityAddTraits(highlighted ? .isSelected : [])
    }

    private func face(pressed: Bool) -> some View {
        let recipe = HazelControlStyles.commandPalette
        let row = recipe.style(part: "item", sizeClass: sizeClass)
        let icon = recipe.style(part: "itemIcon", sizeClass: sizeClass)
        let face = recipe.style(part: "itemFace", sizeClass: sizeClass)
        let label = recipe.style(part: "itemLabel", sizeClass: sizeClass)
        let description = recipe.style(part: "itemDescription", sizeClass: sizeClass)
        let shape = RoundedRectangle(cornerRadius: row.radius ?? 0, style: .continuous)
        return HStack(spacing: row.gap ?? 0) {
            if let person = item.face {
                let side = face.size ?? 24
                AvatarFace(name: person.name, initials: person.initials, src: person.src,
                           options: person.presence.map { ["presence": $0] } ?? [:], sizeClass: sizeClass, side: side)
                    .environment(\.hzAvatarRadius, side / 2)
            } else if let name = item.icon {
                HazelIcon(name: name, size: icon.size)
                    .foregroundStyle((icon.color ?? .token(TesseraTheme.Colors.fg_2)).color)
            }
            let title = Text(item.label).lineLimit(1).hzText(row.merged(label), sizeClass)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let text = item.description {
                let detail = Text(text).lineLimit(1).hzText(description, sizeClass)
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: row.gap ?? 0) { title; detail.fixedSize() }
                    VStack(alignment: .leading, spacing: 0) { title; detail }
                }
            } else {
                title
            }
        }
        .padding(.horizontal, row.paddingX ?? 0)
        .padding(.vertical, row.paddingY ?? 0)
        .frame(minHeight: TableMetrics.target)
        .background(shape.fill(highlighted || pressed ? TesseraTheme.resolvedColor(TesseraTheme.Colors.wash_strong).color : .clear))
        .contentShape(shape)
    }
}
