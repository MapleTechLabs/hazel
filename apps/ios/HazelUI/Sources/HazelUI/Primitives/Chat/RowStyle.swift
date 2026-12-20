import UIKit

/// How a bitmap row is drawn: width, size class, appearance, scale and the app's theme. Rows drawn
/// under one context are interchangeable; a change of any field redraws them.
public struct RowContext: Sendable, Hashable {
    public var width: CGFloat
    public var sizeClass: TesseraTheme.SizeClass
    public var dark: Bool
    public var scale: CGFloat
    /// The theme's revision (`TesseraTheme.Runtime`): another brand colour, gray palette or radius.
    public var theme: Int

    public init(
        width: CGFloat, sizeClass: TesseraTheme.SizeClass = .compact, dark: Bool = false, scale: CGFloat = 3,
        theme: Int = TesseraTheme.Runtime.shared.revision
    ) {
        self.width = width
        self.sizeClass = sizeClass
        self.dark = dark
        self.scale = scale
        self.theme = theme
    }
}

// The UIKit side of the generated theme for rows drawn off the main thread (CoreText needs UIFont and
// UIColor, not SwiftUI's). Values come only from `TesseraTheme`; the SwiftUI side is `Tree/Styling.swift`.

/// Token lookups by name, matching `hazelAppTokens`.
enum Token {
    static func space(_ step: String) -> CGFloat { TesseraTheme.space(step) }
    static func radius(_ name: String) -> CGFloat { min(TesseraTheme.resolvedRadius(name), 1000) }
    static func shadow(_ name: String, dark: Bool) -> TesseraTheme.ShadowLayer? {
        TesseraTheme.shadows[name].flatMap { (dark ? $0.dark : $0.light).first { !$0.inset } }
    }
    static func shadow(_ pair: TesseraTheme.ShadowPair, dark: Bool) -> TesseraTheme.ShadowLayer? {
        (dark ? pair.dark : pair.light).first { !$0.inset }
    }
}

/// Inter as UIFont (the same faces `Inter.font` names), falling back to the system font when the app
/// has not registered them yet. A fallback is valid only for this measurement.
enum RowFont {
    static let semibold = TesseraTheme.Font.weightSemibold
    static let bold = TesseraTheme.Font.weightBold

    nonisolated(unsafe) private static var cache: [String: UIFont] = [:]
    private static let lock = NSLock()

    static func inter(_ size: CGFloat, weight: Int, italic: Bool = false) -> UIFont {
        let key = "\(size)-\(weight)-\(italic)"
        lock.lock()
        defer { lock.unlock() }
        if let hit = cache[key] { return hit }
        let name = switch weight {
        case ..<450: "Inter-Regular"
        case ..<550: "Inter-Medium"
        case ..<650: "Inter-SemiBold"
        default: "Inter-Bold"
        }
        let system: UIFont.Weight = switch weight {
        case ..<450: .regular
        case ..<550: .medium
        case ..<650: .semibold
        default: .bold
        }
        let registered = UIFont(name: name, size: size)
        var font = registered ?? UIFont.systemFont(ofSize: size, weight: system)
        if italic, let slanted = font.fontDescriptor.withSymbolicTraits(.traitItalic) {
            font = UIFont(descriptor: slanted, size: size)
        }
        if registered != nil { cache[key] = font }
        return font
    }

    static func mono(_ size: CGFloat) -> UIFont {
        let key = "mono-\(size)"
        lock.lock()
        defer { lock.unlock() }
        if let hit = cache[key] { return hit }
        let font = UIFont.monospacedSystemFont(ofSize: size, weight: .regular)
        cache[key] = font
        return font
    }

    /// A style's font: its type role, `strong`, or the given weight.
    static func of(_ style: HazelStyle, _ sizeClass: TesseraTheme.SizeClass, weight: Int? = nil) -> UIFont {
        let metrics = TesseraTheme.textMetrics(style.text ?? "body", sizeClass)
        let w = weight ?? (style.strong == true ? TesseraTheme.Font.weightStrong : TesseraTheme.Font.weightRegular)
        let font = inter(metrics.size, weight: w)
        return style.numeric == true ? font.withMonospacedDigits() : font
    }
}

/// A control style part resolved for one bitmap row: style, its UIColors under the row's appearance, its font.
struct PartStyle {
    private(set) var style: HazelStyle
    let dark: Bool
    let sizeClass: TesseraTheme.SizeClass

    init(_ sheet: HazelStyleSheet, _ part: String?, _ context: RowContext, options: [String: String] = [:], flags: Set<String> = []) {
        style = sheet.style(part: part, options: options, flags: flags, sizeClass: context.sizeClass)
        dark = context.dark
        sizeClass = context.sizeClass
    }

    var ink: UIColor? { style.color?.ui(dark) }
    var fill: UIColor? { style.background?.ui(dark) }
    var ring: UIColor? { (style.ring?.color ?? style.borderColor)?.ui(dark) }
    var metrics: TesseraTheme.TypeMetrics { TesseraTheme.textMetrics(style.text ?? "body", sizeClass) }
    var lineHeight: CGFloat { style.lineHeight(sizeClass) }
    var tracking: CGFloat { style.tracking(sizeClass) }
    func font(weight: Int? = nil) -> UIFont { RowFont.of(style, sizeClass, weight: weight) }

    /// The same part at another type role, at that role's line height (an emoji-only body).
    func at(_ role: String) -> PartStyle {
        var copy = self
        copy.style.text = role
        copy.style.leading = nil
        return copy
    }
}

/// Icons inside bitmap rows, tinted and cached per size and colour.
enum RowIcon {
    nonisolated(unsafe) private static var cache: [String: UIImage] = [:]
    private static let lock = NSLock()

    static func image(_ name: String, size: CGFloat, color: UIColor) -> UIImage? {
        let key = "\(name)-\(size)-\(color.hashValue)"
        lock.lock()
        defer { lock.unlock() }
        if let hit = cache[key] { return hit }
        let image = HazelIcons.uiImage(name, size: size, color: color)
        cache[key] = image
        return image
    }
}
