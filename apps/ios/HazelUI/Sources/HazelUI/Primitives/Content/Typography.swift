import SwiftUI
import UIKit

// What lane S1's text needs beyond `hzText` (Tree/Styling.swift): the web's line box on every line
// of wrapped text.

extension HazelStyle {
    /// `font(_:)`; kept for the content views' runs (the code step's monospace is in `font` now).
    func typeFont(_ sizeClass: TesseraTheme.SizeClass) -> SwiftUI.Font { font(sizeClass) }

    /// The leading CSS adds to the face's own line height to make the recipe's line box.
    func lineGap(_ sizeClass: TesseraTheme.SizeClass) -> CGFloat {
        max(0, lineHeight(sizeClass) - uiFont(sizeClass).lineHeight)
    }
}

extension View {
    /// `hzText` for copy that may wrap: each line gets the recipe's line height, half the extra above
    /// and half below, as CSS does. `truncate` keeps it to one line, `lineClamp` to its count.
    func hzParagraph(_ style: HazelStyle, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        let gap = style.lineGap(sizeClass)
        return lineSpacing(gap)
            .lineLimit(style.lineLimit)
            .truncationMode(.tail)
            .padding(.vertical, gap / 2)
            .hzText(style, sizeClass)
    }

    /// CSS's automatic minimum width for wrapping copy in a row (a flex item's `min-width: auto`): its
    /// widest word, so a row too narrow for it overflows instead of breaking the word mid-letter or
    /// squeezing the copy to nothing. Text that truncates or clamps has none (overflow hidden), and the
    /// floor stops at `MinContent.cap` so one long token (a key, a URL) still wraps.
    @ViewBuilder func hzMinContent(
        _ string: String, _ style: HazelStyle, _ sizeClass: TesseraTheme.SizeClass
    ) -> some View {
        if style.lineLimit != nil || string.isEmpty {
            self
        } else {
            MinContentLayout(floor: MinContent.width(string, font: style.uiFont(sizeClass), tracking: style.tracking(sizeClass))) {
                self
            }
        }
    }

    /// The same floor for copy in one of the system's own text styles.
    func hzMinContent(_ string: String, _ style: UIFont.TextStyle) -> some View {
        MinContentLayout(floor: MinContent.width(string, font: .preferredFont(forTextStyle: style), tracking: 0)) { self }
    }
}

/// Offers its text no less than `floor`, nor more than the text's own one-line width: a text with room
/// lays out as it would alone, and one that is squeezed stops at its widest word.
private struct MinContentLayout: Layout {
    let floor: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let text = subviews.first else { return .zero }
        return text.sizeThatFits(offer(proposal, text))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard let text = subviews.first else { return }
        text.place(at: bounds.origin, proposal: offer(ProposedViewSize(width: bounds.width, height: bounds.height), text))
    }

    private func offer(_ proposal: ProposedViewSize, _ text: LayoutSubview) -> ProposedViewSize {
        guard let width = proposal.width else { return proposal }
        let least = min(floor, text.sizeThatFits(.unspecified).width)
        return ProposedViewSize(width: max(width, least), height: proposal.height)
    }
}

/// The widest word of a string in a face, measured once per face, size and string.
@MainActor enum MinContent {
    static let cap: CGFloat = 200
    private static var cache: [String: CGFloat] = [:]

    static func width(_ string: String, font: UIFont, tracking: CGFloat) -> CGFloat {
        let key = "\(font.fontName)|\(font.pointSize)|\(tracking)|\(string)"
        if let known = cache[key] { return known }
        let attributes: [NSAttributedString.Key: Any] = [.font: font, .kern: tracking]
        let widest = string.split(whereSeparator: { $0.isWhitespace }).reduce(CGFloat(0)) { widest, word in
            max(widest, (String(word) as NSString).size(withAttributes: attributes).width)
        }
        // SwiftUI lays a word out a hair wider than UIKit measures it: 2pt keeps it on one line (the
        // layout never offers more than the text's own width, so the margin moves nothing).
        let width = min(ceil(widest) + 2, cap)
        if cache.count > 2000 { cache.removeAll() }
        cache[key] = width
        return width
    }
}
