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

extension TesseraTheme.Tracking: Equatable {
    public static func == (lhs: Self, rhs: Self) -> Bool {
        switch (lhs, rhs) {
        case (.wider, .wider): true
        case (.points(let a), .points(let b)): a == b
        default: false
        }
    }
}

extension TesseraTheme.BorderStyle: Equatable {
    public static func == (lhs: Self, rhs: Self) -> Bool {
        switch (lhs, rhs) {
        case (.solid, .solid), (.dashed, .dashed): true
        case (.dash(let a1, let a2), .dash(let b1, let b2)): a1 == b1 && a2 == b2
        default: false
        }
    }
}

extension TesseraTheme.Dimension {
    /// Points value when the dimension is `.points`, else nil.
    public var pointsValue: CGFloat? {
        if case .points(let value) = self { return value }
        return nil
    }
}

extension TesseraTheme.Leading {
    public func resolved(fontSize: CGFloat) -> CGFloat {
        switch self {
        case .points(let value): value
        case .multiple(let factor): fontSize * factor
        }
    }
}

extension TesseraTheme.Style {
    /// Convenience initializer for view-level style overrides layered over a resolved recipe style.
    public init(
        background: TesseraTheme.ThemedColor? = nil,
        color: TesseraTheme.ThemedColor? = nil,
        size: CGFloat? = nil,
        paddingY: CGFloat? = nil,
        baseRadius: CGFloat? = nil,
        shadow: String? = nil
    ) {
        self.init()
        if let background {
            apply(.material(nil))
            apply(.background(background))
        }
        if let color { self.color = color }
        if let size {
            self.width = .points(size)
            self.height = .points(size)
        }
        if let paddingY {
            self.paddingTop = paddingY
            self.paddingBottom = paddingY
        }
        if let baseRadius {
            self.radiusTopStart = baseRadius
            self.radiusTopEnd = baseRadius
            self.radiusBottomStart = baseRadius
            self.radiusBottomEnd = baseRadius
        }
        if let shadow, let pair = TesseraTheme.shadows[shadow] {
            self.shadow = TesseraTheme.ShadowPair(light: pair.light, dark: pair.dark)
        }
    }

    public var gap: CGFloat? { columnGap ?? rowGap }
    public var paddingX: CGFloat? { paddingStart ?? paddingEnd }
    public var paddingY: CGFloat? { paddingTop ?? paddingBottom }
    public var marginX: CGFloat? { marginStart ?? marginEnd }
    public var bleedX: CGFloat? {
        (marginStart ?? marginEnd).flatMap { $0 < 0 ? -$0 : nil }
    }
    public var size: CGFloat? {
        get { width?.pointsValue ?? height?.pointsValue }
        set {
            width = newValue.map { .points($0) }
            height = newValue.map { .points($0) }
        }
    }
    public var fill: Bool? {
        get { width == .full ? true : nil }
        set {
            if newValue == true {
                width = .full
            } else if width == .full {
                width = nil
            }
        }
    }
    public var divider: TesseraTheme.ThemedColor? { ruleBottom }
    public var strong: Bool? { weight.map { $0 >= TesseraTheme.Font.weightStrong } }
    public var mono: Bool? { font == "mono" ? true : nil }
    public var nowrap: Bool? { whitespace == "nowrap" ? true : nil }
    public var truncate: Bool? {
        get { lineClamp == 1 ? true : nil }
        set {
            if newValue == true {
                lineClamp = 1
            } else if lineClamp == 1 {
                lineClamp = nil
            }
        }
    }
    public var allowsHitTesting: Bool? { pointerEvents == "none" ? false : nil }

    public var radius: CGFloat? {
        get { radiusTopStart ?? radiusTopEnd ?? radiusBottomStart ?? radiusBottomEnd }
        set {
            radiusTopStart = newValue
            radiusTopEnd = newValue
            radiusBottomStart = newValue
            radiusBottomEnd = newValue
        }
    }

    public var radiusTop: CGFloat? {
        guard let top = radiusTopStart, top != radiusBottomStart else { return nil }
        return top
    }

    /// Combines `self` with non-nil overrides from `other`.
    public func merged(_ other: TesseraTheme.Style) -> TesseraTheme.Style {
        var out = self
        if let v = other.material { out.apply(.material(v)) }
        if let v = other.layout { out.layout = v }
        if let v = other.columns { out.columns = v }
        if let v = other.wrap { out.wrap = v }
        if let v = other.align { out.align = v }
        if let v = other.alignSelf { out.alignSelf = v }
        if let v = other.justify { out.justify = v }
        if let v = other.columnGap { out.columnGap = v }
        if let v = other.rowGap { out.rowGap = v }
        if let v = other.grow { out.grow = v }
        if let v = other.shrink { out.shrink = v }
        if let v = other.hidden { out.hidden = v }
        if let v = other.divideColor { out.divideColor = v }
        if let v = other.divideInsetStart { out.divideInsetStart = v }
        if let v = other.divideInsetEnd { out.divideInsetEnd = v }
        if let v = other.width { out.width = v }
        if let v = other.height { out.height = v }
        if let v = other.minWidth { out.minWidth = v }
        if let v = other.maxWidth { out.maxWidth = v }
        if let v = other.minHeight { out.minHeight = v }
        if let v = other.maxHeight { out.maxHeight = v }
        if let v = other.aspectRatio { out.aspectRatio = v }
        if let v = other.paddingTop { out.paddingTop = v }
        if let v = other.paddingBottom { out.paddingBottom = v }
        if let v = other.paddingStart { out.paddingStart = v }
        if let v = other.paddingEnd { out.paddingEnd = v }
        if let v = other.marginTop { out.marginTop = v }
        if let v = other.marginBottom { out.marginBottom = v }
        if let v = other.marginStart { out.marginStart = v }
        if let v = other.marginEnd { out.marginEnd = v }
        if let v = other.overflow { out.overflow = v }
        if let v = other.scrollPadding { out.scrollPadding = v }
        if let v = other.scrollbar { out.scrollbar = v }
        if let v = other.pin { out.pin = v }
        if let v = other.zIndex { out.zIndex = v }
        if let v = other.pointerEvents { out.pointerEvents = v }
        if let v = other.background {
            out.apply(.material(nil))
            out.apply(.background(v))
        }
        if let v = other.backgroundOverlay { out.backgroundOverlay = v }
        if let v = other.backgroundGradient { out.backgroundGradient = v }
        if let v = other.color { out.color = v }
        if let v = other.borderColor { out.borderColor = v }
        if let v = other.borderWidth { out.borderWidth = v }
        if let v = other.borderStyle { out.borderStyle = v }
        if let v = other.ruleBottom { out.ruleBottom = v }
        if let v = other.ruleTop { out.ruleTop = v }
        if let v = other.ruleStart { out.ruleStart = v }
        if let v = other.radiusTopStart { out.radiusTopStart = v }
        if let v = other.radiusTopEnd { out.radiusTopEnd = v }
        if let v = other.radiusBottomStart { out.radiusBottomStart = v }
        if let v = other.radiusBottomEnd { out.radiusBottomEnd = v }
        if let v = other.cornerShape { out.cornerShape = v }
        if let v = other.ring { out.ring = v }
        if let v = other.focusRing { out.focusRing = v }
        if let v = other.shadow { out.shadow = v }
        if let v = other.opacity { out.opacity = v }
        if let v = other.scale { out.scale = v }
        if let v = other.rotate { out.rotate = v }
        if let v = other.translateX { out.translateX = v }
        if let v = other.translateY { out.translateY = v }
        if let v = other.text { out.text = v }
        if let v = other.font { out.font = v }
        if let v = other.fontSize { out.fontSize = v }
        if let v = other.leading { out.leading = v }
        if let v = other.tracking { out.tracking = v }
        if let v = other.weight { out.weight = v }
        if let v = other.italic { out.italic = v }
        if let v = other.uppercase { out.uppercase = v }
        if let v = other.textAlign { out.textAlign = v }
        if let v = other.textWrap { out.textWrap = v }
        if let v = other.whitespace { out.whitespace = v }
        if let v = other.overflowWrap { out.overflowWrap = v }
        if let v = other.lineClamp { out.lineClamp = v }
        if let v = other.numeric { out.numeric = v }
        if let v = other.selectable { out.selectable = v }
        if let v = other.stroke { out.stroke = v }
        if let v = other.caretColor { out.caretColor = v }
        if let v = other.placeholderColor { out.placeholderColor = v }
        if let v = other.selectionBackground { out.selectionBackground = v }
        if let v = other.selectionColor { out.selectionColor = v }
        if let v = other.objectFit { out.objectFit = v }
        if let v = other.objectPosition { out.objectPosition = v }
        if let v = other.cursor { out.cursor = v }
        if let v = other.transition { out.transition = v }
        if let v = other.transitionEase { out.transitionEase = v }
        if let v = other.hostMaterial { out.hostMaterial = v }
        if let v = other.hoverEffect { out.hoverEffect = v }
        if let v = other.focusEffectDisabled { out.focusEffectDisabled = v }
        return out
    }

    /// The weight drawn: `weight` over regular.
    public var fontWeight: Int {
        weight ?? TesseraTheme.Font.weightRegular
    }

    /// The code step (`Font.monoStep`) or a recipe's `font == "mono"`: either draws in the system monospace, as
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

    /// The kern between glyphs: the type step's, plus 0.05em when the recipe asks for `wider`, or explicit points.
    public func tracking(_ sizeClass: TesseraTheme.SizeClass) -> CGFloat {
        let metrics = TesseraTheme.text(text ?? .body, sizeClass)
        switch tracking {
        case .wider: return metrics.tracking + 0.05 * metrics.size
        case .points(let value): return value
        case nil: return metrics.tracking
        }
    }

    /// The line box: `leading` when the recipe sets one, else the type step's line height.
    public func lineHeight(_ sizeClass: TesseraTheme.SizeClass) -> CGFloat {
        let metrics = TesseraTheme.text(text ?? .body, sizeClass)
        return leading?.resolved(fontSize: metrics.size) ?? metrics.lineHeight
    }

    /// The lines a text may take: one when it truncates or never wraps, else `lineClamp` (nil: any).
    public var lineLimit: Int? { (self.truncate == true || self.nowrap == true) ? 1 : lineClamp }

    /// The axes `overflow` scrolls (`scrollX`, `scrollY`, `scroll`), nil when the recipe leaves it to the view.
    public var scrollAxes: Axis.Set? {
        switch overflow {
        case .scrollX: .horizontal
        case .scrollY: .vertical
        case .scroll: [.horizontal, .vertical]
        case .visible, .clip, nil: nil
        }
    }

    /// `align` across a column (`start`, `center`, `end`, `stretch`, `baseline`); `fallback` when unset.
    public func horizontalAlignment(_ fallback: HorizontalAlignment = .leading) -> HorizontalAlignment {
        switch align {
        case .start, .stretch, .baseline: .leading
        case .center: .center
        case .end: .trailing
        case nil: fallback
        }
    }

    /// `align` across a row.
    public func verticalAlignment(_ fallback: VerticalAlignment = .top) -> VerticalAlignment {
        switch align {
        case .start, .stretch: .top
        case .center: .center
        case .end: .bottom
        case .baseline: .firstTextBaseline
        case nil: fallback
        }
    }

    /// `textAlign` for multi-line text.
    public var textAlignment: TextAlignment {
        switch textAlign {
        case .center: .center
        case .end: .trailing
        case .start, nil: .leading
        }
    }

    /// The SwiftUI rounded corner style (`continuous` squircle by default, `round` when requested).
    public var roundedCornerStyle: RoundedCornerStyle {
        cornerShape == .round ? .circular : .continuous
    }

    /// The box's outline when corners have different radii; nil for an even box, which stays a `RoundedRectangle`.
    var unevenShape: UnevenRoundedRectangle? {
        let tl = min(radiusTopStart ?? 0, 1000)
        let tr = min(radiusTopEnd ?? 0, 1000)
        let bl = min(radiusBottomStart ?? 0, 1000)
        let br = min(radiusBottomEnd ?? 0, 1000)
        guard !(tl == tr && tr == bl && bl == br) else { return nil }
        return UnevenRoundedRectangle(
            topLeadingRadius: tl, bottomLeadingRadius: bl, bottomTrailingRadius: br,
            topTrailingRadius: tr, style: roundedCornerStyle)
    }

    /// A border's stroke: solid, or for `borderStyle` `dashed` three widths on and three off, as
    /// browsers draw a CSS dashed border.
    func borderStroke(_ width: CGFloat) -> StrokeStyle {
        switch borderStyle {
        case .dashed: StrokeStyle(lineWidth: width, dash: [3 * width, 3 * width])
        case .dash(let on, let off): StrokeStyle(lineWidth: width, dash: [on, off])
        case .solid, nil: StrokeStyle(lineWidth: width)
        }
    }
}

extension View {
    /// A style's text: font, tracking, ink (surface-aware) and a line box of the web's height (single-line labels).
    public func hzText(_ style: TesseraTheme.Style, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        modifier(HzTextModifier(style: style, sizeClass: sizeClass))
    }

    /// A layout's gutter (`inset`): the style's 4-edge padding alone, no box.
    public func hzInset(_ style: TesseraTheme.Style) -> some View {
        padding(.leading, style.paddingStart ?? style.paddingX ?? 0)
            .padding(.trailing, style.paddingEnd ?? style.paddingX ?? 0)
            .padding(.top, style.paddingTop ?? style.paddingY ?? 0)
            .padding(.bottom, style.paddingBottom ?? style.paddingY ?? 0)
    }

    /// A style's box: 4-edge padding, minimum size, fill, overlay/gradient, ring, corner radius, rules, transforms, opacity.
    public func hzBox(_ style: TesseraTheme.Style) -> some View {
        modifier(HzBoxModifier(style: style))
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

    /// Even an identity transform can change text wrapping and pixel alignment in SwiftUI.
    /// Keep the native layout path for boxes whose style declares no transform.
    @ViewBuilder fileprivate func hzTransform(_ style: TesseraTheme.Style) -> some View {
        if style.scale != nil || style.rotate != nil {
            scaleEffect(style.scale ?? 1).rotationEffect(.degrees(style.rotate ?? 0))
        } else {
            self
        }
    }

    @ViewBuilder fileprivate func hzMonospacedDigit(_ on: Bool) -> some View {
        if on { monospacedDigit() } else { self }
    }

    /// `lineClamp` when the recipe sets one; otherwise an outer line limit stays in force.
    @ViewBuilder fileprivate func hzLineLimit(_ lines: Int?) -> some View {
        if let lines { lineLimit(lines).truncationMode(.tail) } else { self }
    }
}

private struct HzTextModifier: ViewModifier {
    let style: TesseraTheme.Style
    let sizeClass: TesseraTheme.SizeClass
    @Environment(\.tesseraSurface) private var surface

    func body(content: Content) -> some View {
        content
            .font(style.font(sizeClass))
            .tracking(style.tracking(sizeClass))
            .hzMonospacedDigit(style.numeric == true)
            .textCase(style.uppercase == true ? .uppercase : nil)
            .multilineTextAlignment(style.textAlignment)
            .hzLineLimit(style.lineClamp)
            .foregroundStyle(style.color?.color(for: surface) ?? Color.primary)
            .frame(minHeight: style.lineHeight(sizeClass))
    }
}

private struct HzBoxModifier: ViewModifier {
    let style: TesseraTheme.Style
    @Environment(\.tesseraSurface) private var surface

    func body(content: Content) -> some View {
        if let uneven = style.unevenShape {
            apply(content, shape: uneven)
        } else {
            apply(content, shape: RoundedRectangle(cornerRadius: min(style.radius ?? 0, 1000), style: style.roundedCornerStyle))
        }
    }

    private func apply<Outline: InsettableShape>(_ content: Content, shape: Outline) -> some View {
        content
            .padding(.leading, style.paddingStart ?? style.paddingX ?? 0)
            .padding(.trailing, style.paddingEnd ?? style.paddingX ?? 0)
            .padding(.top, style.paddingTop ?? style.paddingY ?? 0)
            .padding(.bottom, style.paddingBottom ?? style.paddingY ?? 0)
            .frame(minWidth: style.minWidth?.pointsValue, minHeight: style.minHeight?.pointsValue)
            .frame(maxWidth: style.fill == true ? .infinity : nil, alignment: .leading)
            .background {
                ZStack {
                    shape.fill(style.background?.color(for: surface) ?? .clear)
                    if let gradient = style.backgroundGradient {
                        shape.fill(linearGradient(gradient))
                    }
                    if let wash = style.backgroundOverlay {
                        shape.fill(wash.color(for: surface))
                    }
                }
            }
            .overlay { if let ring = style.ring { shape.strokeBorder(ring.color.color(for: surface), lineWidth: ring.width) } }
            .overlay(alignment: .top) {
                if let ruleTop = style.ruleTop { Rectangle().fill(ruleTop.color(for: surface)).frame(height: 1) }
            }
            .overlay(alignment: .bottom) {
                if let divider = style.divider { Rectangle().fill(divider.color(for: surface)).frame(height: 1) }
            }
            .contentShape(shape)
            .hzTransform(style)
            .opacity(style.opacity ?? 1)
            .allowsHitTesting(style.allowsHitTesting ?? true)
    }

    private func linearGradient(_ spec: TesseraTheme.LinearGradientSpec) -> LinearGradient {
        let radians = (spec.angle - 90) * .pi / 180
        let dx = cos(radians) * 0.5, dy = sin(radians) * 0.5
        let start = UnitPoint(x: 0.5 - dx, y: 0.5 - dy)
        let end = UnitPoint(x: 0.5 + dx, y: 0.5 + dy)
        let stops = spec.stops.map { Gradient.Stop(color: $0.color.color(for: surface), location: $0.at) }
        return LinearGradient(stops: stops, startPoint: start, endPoint: end)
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
