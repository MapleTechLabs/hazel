import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). `ts:callStage`: a call's full view
// (`web/primitives/layout/callStage.ts`). Its four slots are its rows: the `header`, the `tiles` (all
// the room the bars leave), the `strip` and the `controls`; the gutters and gaps are the recipe's.
//
// `gallery` sizes every tile alike, as large as the room holds them all (`fitTiles`, the web's), and
// centres them, a short last row included; with more people than fit at a readable size the tiles
// keep that size and scroll. `spotlight` gives the tiles the whole room, side by side, over the
// strip, which scrolls sideways at a fixed tile size. Where nothing gives the stage a height (a
// snapshot), the tiles get the room the web's `min-height` leaves them.
struct HzCallStage: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    /// The tiles' room where the stage has no height of its own: the web's 6 * space-16 stage less
    /// its header and controls.
    static let idealTilesHeight: CGFloat = 264

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let options = node.options(["layout"])
        let part = { (name: String?) in TesseraTheme.Recipes.callStage.style(part: name, options: options, sizeClass: sizeClass) }
        let root = part(nil)
        let spotlight = (options["layout"] ?? "gallery") == "spotlight"
        let tilesStyle = part("tiles")
        let ids = tree.slot("tiles", of: node)?.children ?? []

        VStack(spacing: 0) {
            bar("header", part("header"))
            GeometryReader { geo in
                let room = CGSize(width: max(0, geo.size.width - 2 * (tilesStyle.paddingX ?? 0)),
                                  height: max(0, geo.size.height - 2 * (tilesStyle.paddingY ?? 0)))
                CallStageTiles(tree: tree, node: node, ids: ids, room: room, spotlight: spotlight,
                               gap: tilesStyle.gap ?? 8, rowGap: tilesStyle.rowGap ?? tilesStyle.gap ?? 8)
                    .padding(.horizontal, tilesStyle.paddingX ?? 0)
                    .padding(.vertical, tilesStyle.paddingY ?? 0)
                    .frame(width: geo.size.width, height: geo.size.height)
            }
            .frame(idealHeight: Self.idealTilesHeight)
            .frame(maxHeight: .infinity)
            if let strip = tree.slot("strip", of: node), !strip.children.isEmpty {
                CallStageStrip(tree: tree, node: node, style: part("strip"), sizeClass: sizeClass)
            }
            bar("controls", part("controls"))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(root.background?.color ?? .clear)
        .foregroundStyle(root.color?.color ?? .primary)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(node.string("label") ?? "")
    }

    /// A bar (the header, the controls): its slot's children in a padded column.
    @ViewBuilder private func bar(_ name: String, _ style: TesseraTheme.Style) -> some View {
        if let slot = tree.slot(name, of: node), !slot.children.isEmpty {
            VStack(alignment: .leading, spacing: style.rowGap ?? 0) { SlotView(tree: tree, node: node, name: name) }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, style.paddingX ?? 0)
                .padding(.vertical, style.paddingY ?? 0)
        }
    }

    // MARK: fitting (the web's `fitTiles`)

    /// A gallery tile is never narrower than this; below it the tiles scroll instead of shrinking.
    static let minTileWidth: CGFloat = 144
    /// Nor wider: one person alone is a tile, not a wall.
    static let maxTileWidth: CGFloat = 960
    private static let wide: CGFloat = 9 / 16
    private static let tallest: CGFloat = 3 / 4
    private static let tallestUpright: CGFloat = 5 / 4
    /// In a wide room, a layout this close to the largest tiles is as good, and the wider one is used.
    private static let nearBest: CGFloat = 0.9

    struct TileFit: Equatable {
        let columns: Int
        let width: CGFloat
        let height: CGFloat
        /// More tiles than fit at `minTileWidth`: they keep that floor and the stage scrolls.
        let crowded: Bool
    }

    /// The size at which `count` tiles fill a `width` by `height` room best, `gap` apart: every column
    /// count is tried for the largest tiles; in a wide room, of the nearly-largest, the fewest rows win.
    static func fitTiles(_ count: Int, _ width: CGFloat, _ height: CGFloat, _ gap: CGFloat) -> TileFit? {
        guard count > 0, width > 0, height > 0 else { return nil }
        let upright = height > width
        let tallest = upright ? tallestUpright : tallest
        var fits: [TileFit] = []
        for columns in 1...count {
            let rows = (count + columns - 1) / columns
            let cellWidth = (width - gap * CGFloat(columns - 1)) / CGFloat(columns)
            let cellHeight = (height - gap * CGFloat(rows - 1)) / CGFloat(rows)
            guard cellWidth > 0, cellHeight > 0 else { continue }
            let tileWidth = min(cellWidth, cellHeight / wide, maxTileWidth)
            fits.append(TileFit(columns: columns, width: tileWidth, height: min(cellHeight, tileWidth * tallest), crowded: false))
        }
        let area = { (fit: TileFit) in fit.width * fit.height }
        let largest = fits.map(area).max() ?? 0
        let near = fits.filter { area($0) >= largest * (upright ? 1 : nearBest) }
        if let best = upright ? near.first : near.last, best.width >= minTileWidth || count == 1 {
            return TileFit(columns: best.columns, width: best.width.rounded(.down), height: best.height.rounded(.down), crowded: false)
        }
        let columns = max(1, Int((width + gap) / (minTileWidth + gap)))
        let tileWidth = ((width - gap * CGFloat(columns - 1)) / CGFloat(columns)).rounded(.down)
        return TileFit(columns: columns, width: tileWidth, height: (tileWidth * wide).rounded(.down), crowded: true)
    }
}

/// The tiles in their room: a gallery's fitted grid (scrolling when crowded), or a spotlight's row.
private struct CallStageTiles: View {
    let tree: Tree
    let node: Node
    let ids: [NodeId]
    let room: CGSize
    let spotlight: Bool
    let gap: CGFloat
    let rowGap: CGFloat

    var body: some View {
        if spotlight, !ids.isEmpty {
            let width = max(0, (room.width - gap * CGFloat(ids.count - 1)) / CGFloat(ids.count))
            grid(TileFit(columns: ids.count, width: width, height: room.height, crowded: false))
        } else if let fit = HzCallStage.fitTiles(ids.count, room.width, room.height, gap) {
            if fit.crowded {
                ScrollView(.vertical) { grid(fit).frame(width: room.width) }
                    .scrollIndicators(.hidden)
            } else {
                grid(fit).frame(width: room.width, height: room.height)
            }
        }
    }

    private typealias TileFit = HzCallStage.TileFit

    private func grid(_ fit: TileFit) -> some View {
        CallTileGrid(columns: fit.columns, tile: CGSize(width: fit.width, height: fit.height), gap: gap, rowGap: rowGap) {
            ForEach(ids, id: \.self) { id in
                if let child = tree.node(id) { NodeView(tree: tree, node: child) }
            }
        }
    }
}

/// Rows of `columns` tiles of one size, each row centred (a short last one too), the block centred in
/// the height it is given.
private struct CallTileGrid: Layout {
    let columns: Int
    let tile: CGSize
    let gap: CGFloat
    let rowGap: CGFloat

    private func rows(_ count: Int) -> Int { columns > 0 ? (count + columns - 1) / columns : 0 }

    private func content(_ count: Int) -> CGSize {
        let rows = rows(count), used = min(count, columns)
        return CGSize(width: CGFloat(used) * tile.width + CGFloat(max(0, used - 1)) * gap,
                      height: CGFloat(rows) * tile.height + CGFloat(max(0, rows - 1)) * rowGap)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let size = content(subviews.count)
        return CGSize(width: max(size.width, proposal.width ?? 0), height: max(size.height, proposal.height ?? 0))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard columns > 0 else { return }
        let size = content(subviews.count)
        let top = bounds.minY + max(0, (bounds.height - size.height) / 2)
        for (index, subview) in subviews.enumerated() {
            let row = index / columns, column = index % columns
            let inRow = min(columns, subviews.count - row * columns)
            let rowWidth = CGFloat(inRow) * tile.width + CGFloat(inRow - 1) * gap
            let left = bounds.minX + (bounds.width - rowWidth) / 2
            subview.place(
                at: CGPoint(x: left + CGFloat(column) * (tile.width + gap), y: top + CGFloat(row) * (tile.height + rowGap)),
                proposal: ProposedViewSize(tile)
            )
        }
    }
}

/// The strip under a spotlight: small 16:9 tiles in a row that scrolls sideways, centred while they fit.
private struct CallStageStrip: View {
    let tree: Tree
    let node: Node
    let style: TesseraTheme.Style
    let sizeClass: TesseraTheme.SizeClass
    @State private var width: CGFloat = 0

    var body: some View {
        // The web's 8 * space-4 (10 * space-4 from 48rem).
        let tileWidth = (TesseraTheme.space["4"] ?? 16) * (sizeClass == .regular ? 10 : 8)
        let inset = style.paddingX ?? 0
        ScrollView(.horizontal) {
            HStack(spacing: style.gap ?? 8) {
                // Each child gets the strip's tile size (a modifier on a `SlotView` frames each child).
                SlotView(tree: tree, node: node, name: "strip")
                    .frame(width: tileWidth, height: (tileWidth * 9 / 16).rounded())
            }
            .environment(\.hzInRow, true)
            .padding(.horizontal, inset)
            .padding(.top, style.paddingTop ?? 0)
            .frame(minWidth: width)
        }
        .scrollIndicators(.hidden)
        .scrollClipDisabled()
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
    }
}
