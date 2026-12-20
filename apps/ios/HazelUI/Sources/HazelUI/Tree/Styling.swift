import CoreText
import SwiftUI
import UIKit

// SwiftUI style value type and view modifiers backed directly by generated `TesseraTheme` tokens
// and `@Environment(\.hazelTheme)`.

extension TesseraTheme.SizeClass {
    public init(_ sizeClass: UserInterfaceSizeClass?) {
        self = sizeClass == .regular ? .regular : .compact
    }
}

/// Interactive and semantic control states used by HazelUI primitives.
public enum HazelState: String, Hashable, Sendable {
    case hover
    case pressed
    case focus
    case focused
    case focusVisible
    case focusWithin
    case selected
    case disabled
    case loading
    case groupHover
    case invalid
    case destructive
    case emphasized
    case linked
}

/// Resolved SwiftUI box, layout, border, shadow, transform, and typography style for a HazelUI primitive.
public struct HazelStyle: Sendable {
    public enum Dimension: Sendable, Equatable {
        case points(CGFloat)
        case percent(CGFloat)
        case full
        case auto
        case unbounded

        public var pointsValue: CGFloat? {
            if case .points(let value) = self { return value }
            return nil
        }

        public func resolve(in available: CGFloat) -> CGFloat? {
            switch self {
            case .points(let n): return n
            case .percent(let n): return available * n / 100
            case .full: return available
            case .auto, .unbounded: return nil
            }
        }
    }

    public enum Columns: Sendable, Equatable {
        case fixed(Int)
        case equal
        case adaptive(CGFloat, fit: Bool)
    }

    public enum Pin: Sendable, Equatable {
        case fill(top: CGFloat?, bottom: CGFloat?, start: CGFloat?, end: CGFloat?)
        case anchor(String, x: CGFloat?, y: CGFloat?)
    }

    public enum ObjectFit: String, Sendable, Equatable {
        case cover, contain, fill
    }

    public enum ObjectPosition: String, Sendable, Equatable {
        case center, top, bottom
    }

    public enum Tracking: Sendable, Equatable {
        case wider
        case points(CGFloat)
    }

    public enum Leading: Sendable, Equatable {
        case points(CGFloat)
        case multiple(CGFloat)

        public func resolved(fontSize: CGFloat) -> CGFloat {
            switch self {
            case .points(let value): value
            case .multiple(let factor): fontSize * factor
            }
        }
    }

    public enum BorderStyle: Sendable, Equatable {
        case solid
        case dashed
        case dash(CGFloat, CGFloat)
    }

    public enum Align: String, Sendable, Equatable {
        case start, center, end, stretch, baseline
    }

    public enum Justify: String, Sendable, Equatable {
        case start, center, end, between, around, evenly
    }

    public enum TextAlign: String, Sendable, Equatable {
        case start, center, end
    }

    public enum Overflow: String, Sendable, Equatable {
        case visible, clip, scrollX, scrollY, scroll
    }

    public enum CornerShape: String, Sendable, Equatable {
        case continuous, round
    }

    public enum LayoutKind: String, Sendable, Equatable {
        case row, column, grid, inline, inlineRow, block, contents
    }

    public struct Ring: Sendable, Equatable {
        public var color: HazelColor
        public var width: CGFloat
        public var inset: Bool
        public init(color: HazelColor, width: CGFloat = 1, inset: Bool = false) {
            self.color = color
            self.width = width
            self.inset = inset
        }
    }

    public struct FocusRing: Sendable, Equatable {
        public var color: HazelColor
        public var width: CGFloat
        public var offset: CGFloat
        public init(color: HazelColor, width: CGFloat = 2, offset: CGFloat = 2) {
            self.color = color
            self.width = width
            self.offset = offset
        }
    }

    public struct GradientStop: Sendable, Equatable {
        public var color: HazelColor
        public var at: Double
        public init(color: HazelColor, at: Double) {
            self.color = color
            self.at = at
        }
    }

    public struct LinearGradientSpec: Sendable, Equatable {
        public var angle: Double
        public var stops: [GradientStop]
        public init(angle: Double, stops: [GradientStop]) {
            self.angle = angle
            self.stops = stops
        }
    }

    // Layout
    public var layout: LayoutKind?
    public var columns: Columns?
    public var wrap: Bool?
    public var align: Align?
    public var alignSelf: Align?
    public var justify: Justify?
    public var columnGap: CGFloat?
    public var rowGap: CGFloat?
    public var grow: Bool?
    public var shrink: Bool?
    public var hidden: Bool?
    public var divideColor: HazelColor?
    public var divideInsetStart: CGFloat?
    public var divideInsetEnd: CGFloat?

    // Sizing
    public var width: Dimension?
    public var height: Dimension?
    public var minWidth: Dimension?
    public var maxWidth: Dimension?
    public var minHeight: Dimension?
    public var maxHeight: Dimension?
    public var aspectRatio: CGFloat?

    // Spacing
    public var paddingTop: CGFloat?
    public var paddingBottom: CGFloat?
    public var paddingStart: CGFloat?
    public var paddingEnd: CGFloat?
    public var marginTop: CGFloat?
    public var marginBottom: CGFloat?
    public var marginStart: CGFloat?
    public var marginEnd: CGFloat?

    // Scrolling & Positioning
    public var overflow: Overflow?
    public var scrollPadding: CGFloat?
    public var scrollbar: String?
    public var pin: Pin?
    public var zIndex: Double?
    public var pointerEvents: String?

    // Surface & Border
    public var material: TesseraTheme.MaterialSpec?
    public var background: HazelColor?
    public var backgroundOverlay: HazelColor?
    public var backgroundGradient: LinearGradientSpec?
    public var color: HazelColor?
    public var borderColor: HazelColor?
    public var borderWidth: CGFloat?
    public var borderStyle: BorderStyle?
    public var ruleBottom: HazelColor?
    public var ruleTop: HazelColor?
    public var ruleStart: HazelColor?

    // Corners (stored in unscaled base points and scaled dynamically via `TesseraTheme.scaledRadius`)
    public var baseRadiusTopStart: CGFloat?
    public var baseRadiusTopEnd: CGFloat?
    public var baseRadiusBottomStart: CGFloat?
    public var baseRadiusBottomEnd: CGFloat?
    public var cornerShape: CornerShape?

    // Decoration & Transform
    public var ring: Ring?
    public var focusRing: FocusRing?
    public var shadow: TesseraTheme.ShadowPair?
    public var opacity: Double?
    public var scale: CGFloat?
    public var rotate: Double?
    public var translateX: Dimension?
    public var translateY: Dimension?

    // Typography
    public var text: String?
    public var font: String?
    public var fontSize: CGFloat?
    public var leading: Leading?
    public var tracking: Tracking?
    public var weight: Int?
    public var italic: Bool?
    public var uppercase: Bool?
    public var textAlign: TextAlign?
    public var textWrap: String?
    public var whitespace: String?
    public var overflowWrap: String?
    public var lineClamp: Int?
    public var numeric: Bool?
    public var selectable: Bool?
    public var stroke: Bool?

    // Form & Media & Motion
    public var caretColor: HazelColor?
    public var placeholderColor: HazelColor?
    public var selectionBackground: HazelColor?
    public var selectionColor: HazelColor?
    public var objectFit: ObjectFit?
    public var objectPosition: ObjectPosition?
    public var cursor: String?
    public var transition: Double?
    public var transitionEase: String?
    public var hostMaterial: String?
    public var hoverEffect: String?
    public var focusEffectDisabled: Bool?

    public init() {}

    /// Convenience initializer for view-level style overrides layered over a control style.
    public init(
        background: HazelColor? = nil,
        color: HazelColor? = nil,
        size: CGFloat? = nil,
        paddingY: CGFloat? = nil,
        baseRadius: CGFloat? = nil,
        shadow: String? = nil
    ) {
        self.init()
        if let background {
            self.material = nil
            self.background = background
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
            self.baseRadiusTopStart = baseRadius
            self.baseRadiusTopEnd = baseRadius
            self.baseRadiusBottomStart = baseRadius
            self.baseRadiusBottomEnd = baseRadius
        }
        if let shadow, let pair = TesseraTheme.shadows[shadow] {
            self.shadow = pair
        }
    }

    public var radiusTopStart: CGFloat? {
        get { baseRadiusTopStart.map(TesseraTheme.scaledRadius) }
        set { baseRadiusTopStart = newValue.map(TesseraTheme.unscaledRadius) }
    }
    public var radiusTopEnd: CGFloat? {
        get { baseRadiusTopEnd.map(TesseraTheme.scaledRadius) }
        set { baseRadiusTopEnd = newValue.map(TesseraTheme.unscaledRadius) }
    }
    public var radiusBottomStart: CGFloat? {
        get { baseRadiusBottomStart.map(TesseraTheme.scaledRadius) }
        set { baseRadiusBottomStart = newValue.map(TesseraTheme.unscaledRadius) }
    }
    public var radiusBottomEnd: CGFloat? {
        get { baseRadiusBottomEnd.map(TesseraTheme.scaledRadius) }
        set { baseRadiusBottomEnd = newValue.map(TesseraTheme.unscaledRadius) }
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
    public var divider: HazelColor? { ruleBottom }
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

    public mutating func setBaseRadius(_ value: CGFloat) {
        baseRadiusTopStart = value
        baseRadiusTopEnd = value
        baseRadiusBottomStart = value
        baseRadiusBottomEnd = value
    }

    public mutating func setPadding(top: CGFloat? = nil, bottom: CGFloat? = nil, start: CGFloat? = nil, end: CGFloat? = nil) {
        if let top { paddingTop = top }
        if let bottom { paddingBottom = bottom }
        if let start { paddingStart = start }
        if let end { paddingEnd = end }
    }

    public mutating func setPadding(x: CGFloat? = nil, y: CGFloat? = nil) {
        if let x { paddingStart = x; paddingEnd = x }
        if let y { paddingTop = y; paddingBottom = y }
    }

    public mutating func setPadding(_ all: CGFloat) {
        paddingTop = all; paddingBottom = all; paddingStart = all; paddingEnd = all
    }

    public var radiusTop: CGFloat? {
        guard let top = radiusTopStart, top != radiusBottomStart else { return nil }
        return top
    }

    /// Combines `self` with non-nil overrides from `other`.
    public func merged(_ other: HazelStyle) -> HazelStyle {
        var out = self
        if let v = other.material {
            out.background = nil
            out.material = v
        }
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
            out.material = nil
            out.background = v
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
        if let v = other.baseRadiusTopStart { out.baseRadiusTopStart = v }
        if let v = other.baseRadiusTopEnd { out.baseRadiusTopEnd = v }
        if let v = other.baseRadiusBottomStart { out.baseRadiusBottomStart = v }
        if let v = other.baseRadiusBottomEnd { out.baseRadiusBottomEnd = v }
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

    /// The code step (`"code"`) or explicit `font == "mono"`: draws in the system monospace.
    public var isMono: Bool { mono == true || (text ?? "body") == TesseraTheme.Font.monoStep }

    /// Inter (or the system monospace for the code step) at the style's type role and weight.
    public func font(_ sizeClass: TesseraTheme.SizeClass) -> SwiftUI.Font {
        let size = fontSize ?? TesseraTheme.textMetrics(text ?? "body", sizeClass).size
        if isMono { return .system(size: size, weight: Inter.systemWeight(fontWeight), design: .monospaced) }
        return Inter.font(size: size, weight: fontWeight)
    }

    /// The face `font(_:)` draws, for line metrics and bitmap text (system when Inter is not registered).
    public func uiFont(_ sizeClass: TesseraTheme.SizeClass) -> UIFont {
        let size = fontSize ?? TesseraTheme.textMetrics(text ?? "body", sizeClass).size
        let weight = Inter.uiWeight(fontWeight)
        if isMono { return .monospacedSystemFont(ofSize: size, weight: weight) }
        return UIFont(name: Inter.faceName(fontWeight), size: size) ?? .systemFont(ofSize: size, weight: weight)
    }

    /// The kern between glyphs: the type role's tracking, plus 0.05em when `.wider`, or explicit points.
    public func tracking(_ sizeClass: TesseraTheme.SizeClass) -> CGFloat {
        let metrics = TesseraTheme.textMetrics(text ?? "body", sizeClass)
        switch tracking {
        case .wider: return metrics.tracking + 0.05 * metrics.size
        case .points(let value): return value
        case nil: return metrics.tracking
        }
    }

    /// The line box: `leading` when set, else the type role's line height.
    public func lineHeight(_ sizeClass: TesseraTheme.SizeClass) -> CGFloat {
        let metrics = TesseraTheme.textMetrics(text ?? "body", sizeClass)
        return leading?.resolved(fontSize: metrics.size) ?? metrics.lineHeight
    }

    /// The lines a text may take: one when it truncates or never wraps, else `lineClamp`.
    public var lineLimit: Int? { (self.truncate == true || self.nowrap == true) ? 1 : lineClamp }

    /// The axes `overflow` scrolls (`scrollX`, `scrollY`, `scroll`), nil otherwise.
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

    /// The box's outline when corners have different radii; nil for an even box.
    public var unevenShape: UnevenRoundedRectangle? {
        let tl = min(radiusTopStart ?? 0, 1000)
        let tr = min(radiusTopEnd ?? 0, 1000)
        let bl = min(radiusBottomStart ?? 0, 1000)
        let br = min(radiusBottomEnd ?? 0, 1000)
        guard !(tl == tr && tr == bl && bl == br) else { return nil }
        return UnevenRoundedRectangle(
            topLeadingRadius: tl, bottomLeadingRadius: bl, bottomTrailingRadius: br,
            topTrailingRadius: tr, style: roundedCornerStyle)
    }

    /// A border's stroke: solid, or dashed (3 widths on, 3 off).
    public func borderStroke(_ width: CGFloat) -> StrokeStyle {
        switch borderStyle {
        case .dashed: StrokeStyle(lineWidth: width, dash: [3 * width, 3 * width])
        case .dash(let on, let off): StrokeStyle(lineWidth: width, dash: [on, off])
        case .solid, nil: StrokeStyle(lineWidth: width)
        }
    }
}

extension View {
    /// A style's text: font, tracking, theme-aware ink, and line box height.
    public func hzText(_ style: HazelStyle, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        modifier(HzTextModifier(style: style, sizeClass: sizeClass))
    }

    /// A layout's gutter (`inset`): 4-edge padding alone, no box.
    public func hzInset(_ style: HazelStyle) -> some View {
        padding(.leading, style.paddingStart ?? style.paddingX ?? 0)
            .padding(.trailing, style.paddingEnd ?? style.paddingX ?? 0)
            .padding(.top, style.paddingTop ?? style.paddingY ?? 0)
            .padding(.bottom, style.paddingBottom ?? style.paddingY ?? 0)
    }

    /// A style's box: 4-edge padding, minimum size, theme-aware fill, overlay/gradient, ring, corners, rules, transforms, opacity.
    public func hzBox(_ style: HazelStyle) -> some View {
        modifier(HzBoxModifier(style: style))
    }

    /// Expands touch hit area to at least 44pt on allowed edges without affecting layout.
    public func hzHitTarget(_ edges: Edge.Set = .all) -> some View {
        contentShape(HitTarget(edges: edges))
    }

    /// A square of the style's `size` (an icon, an avatar, an icon-only control).
    @ViewBuilder public func hzSize(_ style: HazelStyle) -> some View {
        if let size = style.size { frame(width: size, height: size) } else { self }
    }

    @ViewBuilder fileprivate func hzTransform(_ style: HazelStyle) -> some View {
        if style.scale != nil || style.rotate != nil {
            scaleEffect(style.scale ?? 1).rotationEffect(.degrees(style.rotate ?? 0))
        } else {
            self
        }
    }

    @ViewBuilder fileprivate func hzMonospacedDigit(_ on: Bool) -> some View {
        if on { monospacedDigit() } else { self }
    }

    @ViewBuilder fileprivate func hzLineLimit(_ lines: Int?) -> some View {
        if let lines { lineLimit(lines).truncationMode(.tail) } else { self }
    }
}

private struct HzTextModifier: ViewModifier {
    let style: HazelStyle
    let sizeClass: TesseraTheme.SizeClass
    @Environment(\.hazelTheme) private var theme

    func body(content: Content) -> some View {
        content
            .font(style.font(sizeClass))
            .tracking(style.tracking(sizeClass))
            .hzMonospacedDigit(style.numeric == true)
            .textCase(style.uppercase == true ? .uppercase : nil)
            .multilineTextAlignment(style.textAlignment)
            .hzLineLimit(style.lineClamp)
            .foregroundStyle(style.color?.color(for: theme) ?? Color.primary)
            .frame(minHeight: style.lineHeight(sizeClass))
    }
}

private struct HzBoxModifier: ViewModifier {
    let style: HazelStyle
    @Environment(\.hazelTheme) private var theme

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
                    shape.fill(style.background?.color(for: theme) ?? .clear)
                    if let gradient = style.backgroundGradient {
                        shape.fill(linearGradient(gradient))
                    }
                    if let wash = style.backgroundOverlay {
                        shape.fill(wash.color(for: theme))
                    }
                }
            }
            .overlay { if let ring = style.ring { shape.strokeBorder(ring.color.color(for: theme), lineWidth: ring.width) } }
            .overlay(alignment: .top) {
                if let ruleTop = style.ruleTop { Rectangle().fill(ruleTop.color(for: theme)).frame(height: 1) }
            }
            .overlay(alignment: .bottom) {
                if let divider = style.divider { Rectangle().fill(divider.color(for: theme)).frame(height: 1) }
            }
            .contentShape(shape)
            .hzTransform(style)
            .opacity(style.opacity ?? 1)
            .allowsHitTesting(style.allowsHitTesting ?? true)
    }

    private func linearGradient(_ spec: HazelStyle.LinearGradientSpec) -> LinearGradient {
        let radians = (spec.angle - 90) * .pi / 180
        let dx = cos(radians) * 0.5, dy = sin(radians) * 0.5
        let start = UnitPoint(x: 0.5 - dx, y: 0.5 - dy)
        let end = UnitPoint(x: 0.5 + dx, y: 0.5 + dy)
        let stops = spec.stops.map { Gradient.Stop(color: $0.color.color(for: theme), location: $0.at) }
        return LinearGradient(stops: stops, startPoint: start, endPoint: end)
    }
}

/// `hzHitTarget`'s shape: the view's own box, grown to the 44pt minimum on the edges allowed.
private struct HitTarget: Shape {
    let edges: Edge.Set

    private static var side: CGFloat { TesseraTheme.space("11") }

    func path(in rect: CGRect) -> Path {
        let (leading, trailing) = Self.split(Self.side - rect.width, edges.contains(.leading), edges.contains(.trailing))
        let (top, bottom) = Self.split(Self.side - rect.height, edges.contains(.top), edges.contains(.bottom))
        return Path(CGRect(x: rect.minX - leading, y: rect.minY - top,
                           width: rect.width + leading + trailing, height: rect.height + top + bottom))
    }

    private static func split(_ shortfall: CGFloat, _ start: Bool, _ end: Bool) -> (CGFloat, CGFloat) {
        let short = max(0, shortfall)
        if start, end { return (short / 2, short / 2) }
        return (start ? short : 0, end ? short : 0)
    }
}

/// Inter, the web's own font files. The app registers them once at launch (`register()`); unregistered,
/// SwiftUI falls back to the system font.
public enum Inter {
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

    public static func faceName(_ weight: Int) -> String {
        switch weight {
        case ..<450: "Inter-Regular"
        case ..<550: "Inter-Medium"
        case ..<650: "Inter-SemiBold"
        default: "Inter-Bold"
        }
    }

    public static func systemWeight(_ weight: Int) -> SwiftUI.Font.Weight {
        switch weight {
        case ..<450: .regular
        case ..<550: .medium
        case ..<650: .semibold
        default: .bold
        }
    }

    public static func uiWeight(_ weight: Int) -> UIFont.Weight {
        switch weight {
        case ..<450: .regular
        case ..<550: .medium
        case ..<650: .semibold
        default: .bold
        }
    }
}
