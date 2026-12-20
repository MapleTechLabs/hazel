import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). A column on a surface (card, inset, muted,
// overlay, danger, flush, none): its children stretch to its width, spaced by its recipe's row gap.
// `flush` (`frame-flush`) packs its rows edge to edge inside the border, clipped to the corners.
// The `footer` slot closes it: a row under a hairline, its parts spread to either end (the web's
// `justify-between`).
struct HzFrame: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzInRow) private var inRow

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let surface = node[prop: "surface"]?.string
        let style = HazelControlStyles.frame.style(options: surface.map { ["surface": $0] } ?? [:], sizeClass: sizeClass)
        let flush = surface == "flush"
        VStack(alignment: .leading, spacing: style.rowGap ?? 0) {
            ChildrenView(tree: tree, node: node).frame(maxWidth: .infinity, alignment: .leading)
            if let footer = tree.slot("footer", of: node), !tree.content(of: footer).isEmpty {
                FrameFooter(tree: tree, slot: footer, sizeClass: sizeClass)
            }
        }
        .environment(\.hzInRow, false)
        .hzFillWidth(!inRow)
        .hzBox(style)
        .hzClip(flush ? style.radius : nil)
        .hzBorder(style)
        .hzShadow(style)
    }
}

/// The frame's `footer` slot: its parts in a row, the first at the start, the last at the end.
private struct FrameFooter: View {
    let tree: Tree
    let slot: Node
    let sizeClass: TesseraTheme.SizeClass

    var body: some View {
        let style = HazelControlStyles.frame.style(part: "footer", sizeClass: sizeClass)
        let parts = tree.content(of: slot)
        let gap = style.gap ?? 0
        HStack(alignment: .center, spacing: gap) {
            ForEach(Array(parts.enumerated()), id: \.element.id) { index, part in
                if index > 0 { Spacer(minLength: 0) }
                NodeView(tree: tree, node: part)
            }
        }
        .environment(\.hzInRow, true)
        .padding(.top, style.paddingTop ?? 0)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Rectangle().fill(TesseraTheme.resolvedColor(TesseraTheme.Colors.border).color).frame(height: 1) }
    }
}

private extension View {
    @ViewBuilder func hzClip(_ radius: CGFloat?) -> some View {
        if let radius { clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous)) } else { self }
    }
}
