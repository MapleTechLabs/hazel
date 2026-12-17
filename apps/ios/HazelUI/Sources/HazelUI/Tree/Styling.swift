import CoreText
import SwiftUI
import UIKit

// A recipe's resolved `TesseraTheme.Style` as SwiftUI, shared by every primitive (moved from the spike's
// `Theme.swift`). Values come only from the generated theme; this file adds none.

extension TesseraTheme.SizeClass {
    public init(_ sizeClass: UserInterfaceSizeClass?) {
        self = sizeClass == .regular ? .regular : .compact
    }
}

extension TesseraTheme.Style {
    /// The weight drawn: `weight` (semibold, bold) over `strong` (medium) over regular.
    public var fontWeight: Int {
        weight ?? (strong == true ? TesseraTheme.Font.weightStrong : TesseraTheme.Font.weightRegular)
    }

    /// The code step (`Font.monoStep`) or a recipe's `mono`: either draws in the system monospace, as
    /// the web's `font.mono` does.
    public var isMono: Bool { mono == true || (text ?? .body) == TesseraTheme.Font.monoStep }

    /// Inter (or the system monospace for the code step) at the style's type step and weight.
    public func font(_ sizeClass: TesseraTheme.SizeClass) -> SwiftUI.Font {
        let size = TesseraTheme.text(text ?? .body, sizeClass).size
        if isMono { return .system(size: size, weight: Inter.systemWeight(fontWeight), design: .monospaced) }
        return Inter.font(size: size, weight: fontWeight)
    }

    /// The face `font(_:)` draws, for line metrics and bitmap text (system when Inter is not registered).
    public func uiFont(_ sizeClass: TesseraTheme.SizeClass) -> UIFont {
        let size = TesseraTheme.text(text ?? .body, sizeClass).size
        let weight = Inter.uiWeight(fontWeight)
        if isMono { return .monospacedSystemFont(ofSize: size, weight: weight) }
        return UIFont(name: Inter.faceName(fontWeight), size: size) ?? .systemFont(ofSize: size, weight: weight)
    }

    /// The kern between glyphs: the type step's, plus 0.05em when the recipe asks for `wider`.
    public func tracking(_ sizeClass: TesseraTheme.SizeClass) -> CGFloat {
        let metrics = TesseraTheme.text(text ?? .body, sizeClass)
        let wider: TesseraTheme.Tracking? = tracking
        return metrics.tracking + (wider == .wider ? 0.05 * metrics.size : 0)
    }

    /// The line box: `leading` when the recipe sets one, else the type step's line height.
    public func lineHeight(_ sizeClass: TesseraTheme.SizeClass) -> CGFloat {
        leading ?? TesseraTheme.text(text ?? .body, sizeClass).lineHeight
    }

    /// The lines a text may take: one when it truncates or never wraps, else `lineClamp` (nil: any).
    public var lineLimit: Int? { truncate == true || nowrap == true ? 1 : lineClamp }

    /// The axes `overflow` scrolls (`scrollX`, `scrollY`), nil when the recipe leaves it to the view.
    public var scrollAxes: Axis.Set? {
        switch overflow {
        case .scrollX: .horizontal
        case .scrollY: .vertical
        case nil: nil
        }
    }

    /// `align` across a column (`start`, `center`, `end`); `fallback` when the recipe leaves it unset.
    public func horizontalAlignment(_ fallback: HorizontalAlignment = .leading) -> HorizontalAlignment {
        switch align {
        case .start: .leading
        case .center: .center
        case .end: .trailing
        case nil: fallback
        }
    }

    /// `align` across a row.
    public func verticalAlignment(_ fallback: VerticalAlignment = .top) -> VerticalAlignment {
        switch align {
        case .start: .top
        case .center: .center
        case .end: .bottom
        case nil: fallback
        }
    }

    /// `textAlign` for multi-line text.
    public var textAlignment: TextAlignment { textAlign == .center ? .center : .leading }

    /// The box's outline when `radiusTop` sets its two top corners apart from `radius` (a bar hanging
    /// under an edge); nil for an even box, which stays a `RoundedRectangle`.
    var unevenShape: UnevenRoundedRectangle? {
        guard let top = radiusTop else { return nil }
        let rest = min(radius ?? 0, 1000)
        return UnevenRoundedRectangle(
            topLeadingRadius: min(top, 1000), bottomLeadingRadius: rest, bottomTrailingRadius: rest,
            topTrailingRadius: min(top, 1000), style: .continuous)
    }

    /// A border's stroke: solid, or for `borderStyle` `dashed` three widths on and three off, as
    /// browsers draw a CSS dashed border.
    func borderStroke(_ width: CGFloat) -> StrokeStyle {
        StrokeStyle(lineWidth: width, dash: borderStyle == .dashed ? [3 * width, 3 * width] : [])
    }
}

extension View {
    /// A style's text: font, tracking, ink and a line box of the web's height (single-line labels).
    public func hzText(_ style: TesseraTheme.Style, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        font(style.font(sizeClass))
            .tracking(style.tracking(sizeClass))
            .hzMonospacedDigit(style.numeric == true)
            .textCase(style.uppercase == true ? .uppercase : nil)
            .multilineTextAlignment(style.textAlignment)
            .hzLineLimit(style.lineClamp)
            .foregroundStyle(style.color?.color ?? Color.primary)
            .frame(minHeight: style.lineHeight(sizeClass))
    }

    /// A layout's gutter (`inset`): the style's padding alone, no box.
    public func hzInset(_ style: TesseraTheme.Style) -> some View {
        padding(.horizontal, style.paddingX ?? 0).padding(.vertical, style.paddingY ?? 0)
    }

    /// A style's box: padding, minimum size, fill, ring, corner radius, bottom divider, opacity.
    @ViewBuilder public func hzBox(_ style: TesseraTheme.Style) -> some View {
        if let uneven = style.unevenShape {
            hzBox(style, uneven)
        } else {
            hzBox(style, RoundedRectangle(cornerRadius: min(style.radius ?? 0, 1000), style: .continuous))
        }
    }

    private func hzBox<Outline: InsettableShape>(_ style: TesseraTheme.Style, _ shape: Outline) -> some View {
        // `paddingStart` overrides the leading half of `paddingX`, as CSS's `pl-*` after `px-*`.
        padding(.leading, style.paddingStart ?? style.paddingX ?? 0)
            .padding(.trailing, style.paddingX ?? 0)
            .padding(.vertical, style.paddingY ?? 0)
            .frame(minWidth: style.minWidth, minHeight: style.minHeight)
            .frame(maxWidth: style.fill == true ? .infinity : nil, alignment: .leading)
            .background(shape.fill(style.background?.color ?? .clear))
            .overlay { if let ring = style.ring { shape.strokeBorder(ring.color, lineWidth: 1) } }
            .overlay(alignment: .bottom) {
                if let divider = style.divider { Rectangle().fill(divider.color).frame(height: 1) }
            }
            .contentShape(shape)
            .opacity(style.opacity ?? 1)
    }

    /// A control drawn smaller than a finger takes touches from at least 44pt around it; its layout
    /// does not change. `edges` are the sides that may grow: leave out one flush against another
    /// control, and the opposite side takes the whole shortfall.
    public func hzHitTarget(_ edges: Edge.Set = .all) -> some View {
        contentShape(HitTarget(edges: edges))
    }

    /// A square of the style's `size` (an icon, an avatar, an icon-only control).
    @ViewBuilder public func hzSize(_ style: TesseraTheme.Style) -> some View {
        if let size = style.size { frame(width: size, height: size) } else { self }
    }

    @ViewBuilder fileprivate func hzMonospacedDigit(_ on: Bool) -> some View {
        if on { monospacedDigit() } else { self }
    }

    /// `lineClamp` when the recipe sets one; otherwise an outer line limit stays in force.
    @ViewBuilder fileprivate func hzLineLimit(_ lines: Int?) -> some View {
        if let lines { lineLimit(lines).truncationMode(.tail) } else { self }
    }
}

/// `hzHitTarget`'s shape: the view's own box, grown to the 44pt minimum on the edges allowed.
private struct HitTarget: Shape {
    let edges: Edge.Set

    private static let side = TesseraTheme.space["11"] ?? 0

    func path(in rect: CGRect) -> Path {
        let (leading, trailing) = Self.split(Self.side - rect.width, edges.contains(.leading), edges.contains(.trailing))
        let (top, bottom) = Self.split(Self.side - rect.height, edges.contains(.top), edges.contains(.bottom))
        return Path(CGRect(x: rect.minX - leading, y: rect.minY - top,
                           width: rect.width + leading + trailing, height: rect.height + top + bottom))
    }

    /// An axis's shortfall over its two edges: halved, or all of it on the only one that may grow.
    private static func split(_ shortfall: CGFloat, _ start: Bool, _ end: Bool) -> (CGFloat, CGFloat) {
        let short = max(0, shortfall)
        if start, end { return (short / 2, short / 2) }
        return (start ? short : 0, end ? short : 0)
    }
}

/// Inter, the web's own font files. The app registers them once at launch (`register()`); unregistered,
/// SwiftUI falls back to the system font.
public enum Inter {
    /// Registers every `.ttf` in `folder` (default: the main bundle's `fonts`, from `scripts/fonts.py`).
    public static func register(from folder: URL? = Bundle.main.resourceURL?.appendingPathComponent("fonts")) {
        guard let folder, let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        else { return }
        for file in files where file.pathExtension == "ttf" {
            CTFontManagerRegisterFontsForURL(file as CFURL, .process, nil)
        }
    }

    public static func font(size: CGFloat, weight: Int) -> SwiftUI.Font {
        .custom(faceName(weight), fixedSize: size)
    }

    /// The registered face for a CSS weight (400, 500, 600, 700).
    public static func faceName(_ weight: Int) -> String {
        switch weight {
        case ..<450: "Inter-Regular"
        case ..<550: "Inter-Medium"
        case ..<650: "Inter-SemiBold"
        default: "Inter-Bold"
        }
    }

    /// The system font's weight for a CSS weight, for the monospace and fallback faces.
    public static func systemWeight(_ weight: Int) -> SwiftUI.Font.Weight {
        switch weight {
        case ..<450: .regular
        case ..<550: .medium
        case ..<650: .semibold
        default: .bold
        }
    }

    /// `systemWeight` for UIKit.
    public static func uiWeight(_ weight: Int) -> UIFont.Weight {
        switch weight {
        case ..<450: .regular
        case ..<550: .medium
        case ..<650: .semibold
        default: .bold
        }
    }
}
