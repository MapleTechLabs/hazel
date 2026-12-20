import SwiftUI

// Box helpers beyond `hzBox` (Tree/Styling.swift): border, shadow, wrapping flow, and block width.

extension EnvironmentValues {
    /// True inside a horizontal stack or scroll: blocks there size to their content, as flex items do.
    @Entry var hzInRow = false
    /// The size an `ts:icon` draws at when its container sets one.
    @Entry var hzIconSize: CGFloat? = nil
}

extension Node {
    /// The style options among `keys` this node sets (an unset option takes the control's default).
    func options(_ keys: [String]) -> [String: String] {
        keys.reduce(into: [:]) { out, key in
            if let value = self[prop: key]?.string { out[key] = value }
        }
    }

    /// `p5-adaptive`: a `regularOnly` node is not drawn at the compact size class, a `compactOnly` one
    /// not at the regular.
    func adaptiveHidden(_ sizeClass: TesseraTheme.SizeClass) -> Bool {
        switch sizeClass {
        case .compact: self[prop: "regularOnly"]?.bool == true
        case .regular: self[prop: "compactOnly"]?.bool == true
        }
    }
}

extension View {
    /// A style's border (`borderColor`, `borderWidth`, dashed for `borderStyle`) inside its corner
    /// radius, theme-aware.
    func hzBorder(_ style: HazelStyle) -> some View {
        modifier(BorderModifier(style: style))
    }

    /// A style's shadow (`TesseraTheme.ShadowPair`), cast by its background shape; inset layers are skipped.
    func hzShadow(_ style: HazelStyle) -> some View {
        modifier(ShadowModifier(shadow: style.shadow, radius: style.radius ?? 0, background: style.background))
    }

    /// Full width with leading content, when `on` (a block in a column).
    @ViewBuilder func hzFillWidth(_ on: Bool, alignment: Alignment = .leading) -> some View {
        if on { frame(minWidth: 0, maxWidth: .infinity, alignment: alignment) } else { self }
    }
}

/// Rows that wrap (CSS `flex-wrap`): each child at its own size, left to right, onto a new line when
/// the next would overflow; `centered` centres each line.
struct HzFlow: Layout {
    struct MeasureWithinLine: LayoutValueKey { static let defaultValue = false }
    struct Grow: LayoutValueKey { static let defaultValue = false }

    var spacing: CGFloat
    var lineSpacing: CGFloat
    var centered = false

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let limit = proposal.width ?? .infinity
        let rows = arrange(limit, subviews)
        let width = rows.map(\.width).max() ?? 0
        let height = rows.map(\.height).reduce(0, +) + lineSpacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: centered ? (proposal.width ?? width) : width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(bounds.width, subviews) {
            var x = bounds.minX + (centered ? (bounds.width - row.width) / 2 : 0)
            let growers = row.items.filter { subviews[$0][Grow.self] }.count
            let free = max(0, bounds.width - row.width) / CGFloat(max(1, growers))
            for index in row.items {
                var size = Self.size(of: subviews[index], within: bounds.width)
                if subviews[index][Grow.self] { size.width += free }
                subviews[index].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: .init(size))
                x += size.width + spacing
            }
            y += row.height + lineSpacing
        }
    }

    private static func size(of subview: LayoutSubview, within limit: CGFloat) -> CGSize {
        let ideal = subview.sizeThatFits(.unspecified)
        guard limit.isFinite, ideal.width > limit || subview[MeasureWithinLine.self] else { return ideal }
        return subview.sizeThatFits(ProposedViewSize(width: limit, height: nil))
    }

    private struct Row { var items: [Int] = [], width: CGFloat = 0, height: CGFloat = 0 }

    private func arrange(_ limit: CGFloat, _ subviews: Subviews) -> [Row] {
        var rows: [Row] = [], row = Row()
        for (index, subview) in subviews.enumerated() {
            let size = Self.size(of: subview, within: limit)
            if !row.items.isEmpty, row.width + spacing + size.width > limit {
                rows.append(row)
                row = Row()
            }
            row.width = row.items.isEmpty ? size.width : row.width + spacing + size.width
            row.height = max(row.height, size.height)
            row.items.append(index)
        }
        if !row.items.isEmpty { rows.append(row) }
        return rows
    }
}

private struct BorderModifier: ViewModifier {
    let style: HazelStyle
    @Environment(\.hazelTheme) private var theme

    func body(content: Content) -> some View {
        if let color = style.borderColor, let width = style.borderWidth, width > 0 {
            content.overlay {
                let resolved = color.color(for: theme)
                let even = RoundedRectangle(cornerRadius: min(style.radius ?? 0, 1000), style: style.roundedCornerStyle)
                if let uneven = style.unevenShape {
                    uneven.strokeBorder(resolved, style: style.borderStroke(width))
                } else if case .dashed = style.borderStyle {
                    even.strokeBorder(resolved, style: style.borderStroke(width))
                } else if case .dash = style.borderStyle {
                    even.strokeBorder(resolved, style: style.borderStroke(width))
                } else {
                    even.strokeBorder(resolved, lineWidth: width)
                }
            }
        } else {
            content
        }
    }
}

private struct ShadowModifier: ViewModifier {
    let shadow: TesseraTheme.ShadowPair?
    let radius: CGFloat
    let background: HazelColor?
    @Environment(\.colorScheme) private var scheme
    @Environment(\.hazelTheme) private var theme

    func body(content: Content) -> some View {
        let layers = shadow.map { scheme == .dark ? $0.dark : $0.light } ?? []
        let outer = layers.filter { !$0.inset }
        content.background {
            ZStack {
                ForEach(outer.indices, id: \.self) { index in
                    let s = outer[index]
                    RoundedRectangle(cornerRadius: min(radius, 1000), style: .continuous)
                        .fill(background?.color(for: theme) ?? .clear)
                        .padding(-s.spread)
                        .shadow(color: Color(uiColor: s.color.uiColor), radius: s.blur / 2, x: s.x, y: s.y)
                }
            }
        }
    }
}
