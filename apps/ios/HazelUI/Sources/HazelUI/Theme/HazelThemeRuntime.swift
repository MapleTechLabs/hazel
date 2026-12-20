import Foundation
import Observation
import os
import SwiftUI
import UIKit

// MARK: - TesseraTheme Runtime & SwiftUI Token Helpers

extension TesseraTheme.RGBA {
    public static let clear = TesseraTheme.RGBA(r: 0, g: 0, b: 0, a: 0)

    public init(_ r: Double, _ g: Double, _ b: Double, _ a: Double) {
        self.init(r: Float(r), g: Float(g), b: Float(b), a: Float(a))
    }

    public var uiColor: UIColor {
        UIColor(red: CGFloat(r), green: CGFloat(g), blue: CGFloat(b), alpha: CGFloat(a))
    }

    public func withAlpha(_ factor: Double) -> TesseraTheme.RGBA {
        TesseraTheme.RGBA(r: r, g: g, b: b, a: Float(max(0, min(1, Double(a) * factor))))
    }
}

extension TesseraTheme.ThemedColor {
    public static let clear = TesseraTheme.ThemedColor(light: .clear, dark: .clear)

    /// Dynamic SwiftUI `Color` resolving for the active light/dark `ColorScheme`.
    public var color: Color {
        Color(uiColor: uiColor)
    }

    /// Dynamic `UIColor` resolving for the active light/dark `UITraitCollection`.
    public var uiColor: UIColor {
        UIColor { traits in
            traits.userInterfaceStyle == .dark ? self.dark.uiColor : self.light.uiColor
        }
    }

    /// UIKit color for `dark` mode or light mode (used by bitmap row renderers).
    public func ui(_ dark: Bool) -> UIColor {
        dark ? self.dark.uiColor : self.light.uiColor
    }

    public func withAlpha(_ factor: Double) -> TesseraTheme.ThemedColor {
        TesseraTheme.ThemedColor(light: light.withAlpha(factor), dark: dark.withAlpha(factor))
    }
}

extension TesseraTheme.MaterialSpec {
    public var useGlassSupported: Bool { true }
    public func useGlass(supported: Bool, reduceTransparency: Bool) -> Bool {
        supported && !reduceTransparency
    }
}

extension TesseraTheme {
    /// Runtime theme customization payload delivered from `script/theme.ts` (`resolveTheme`).
    public struct Palette: Equatable, Sendable {
        public struct Pair: Equatable, Sendable {
            public let light: RGBA
            public let dark: RGBA
            public init(light: RGBA, dark: RGBA) {
                self.light = light
                self.dark = dark
            }
        }

        public let radiusScale: Double
        public let colors: [String: Pair]

        public init(radiusScale: Double = 1, colors: [String: Pair] = [:]) {
            self.radiusScale = radiusScale
            self.colors = colors
        }

        /// The generated tokens' own defaults: no runtime overrides.
        public static let generated = Palette(radiusScale: 1, colors: [:])

        /// The wire form `script/theme.ts` sends: `{ radiusScale, colors: { role: [lr, lg, lb, la, dr, dg, db, da] } }`.
        public init?(json: Data) {
            guard let object = try? JSONSerialization.jsonObject(with: json) as? [String: Any],
                  let scale = (object["radiusScale"] as? NSNumber)?.doubleValue, scale.isFinite, scale > 0,
                  let colors = object["colors"] as? [String: [NSNumber]]
            else { return nil }
            var pairs: [String: Pair] = [:]
            for (name, values) in colors {
                guard values.count == 8 else { return nil }
                let v = values.map(\.doubleValue)
                pairs[name] = Pair(
                    light: TesseraTheme.RGBA(v[0], v[1], v[2], v[3]),
                    dark: TesseraTheme.RGBA(v[4], v[5], v[6], v[7])
                )
            }
            self.init(radiusScale: scale, colors: pairs)
        }
    }

    public static let defaultPalette: Palette = .generated

    public static var baseRadius: [String: CGFloat] {
        tables[ThemeID.root.rawValue]?.radius ?? [:]
    }

    public static var spaceTable: [String: CGFloat] {
        tables[ThemeID.root.rawValue]?.space ?? [:]
    }

    /// Scaled token radii under the active palette preset.
    public static var radius: [String: CGFloat] { Runtime.shared.radii }

    /// Resolves a semantic color token name through runtime overrides first, then scoped `TesseraTheme` tables.
    public static func resolvedColor(_ name: String, theme: ThemeID = .root) -> ThemedColor {
        if theme == .root, let pair = Runtime.shared.color(name) {
            return ThemedColor(light: pair.light, dark: pair.dark)
        }
        return color(name, theme: theme)
    }

    /// Resolves a radius token name with the active runtime `radiusScale`.
    public static func resolvedRadius(_ name: String, theme: ThemeID = .root) -> CGFloat {
        radius(name, theme: theme, scale: Runtime.shared.radiusScale)
    }

    /// Duration token in seconds (generated `TesseraTheme.duration(_:)` stores milliseconds).
    public static func durationSeconds(_ name: String, theme: ThemeID = .root) -> Double {
        duration(name, theme: theme) / 1000.0
    }

    /// Font weights sourced directly from `TesseraTheme.weight(...)`.
    public enum Font {
        public static let monoStep = "code"
        public static var weightRegular: Int { TesseraTheme.weight("regular") ?? 400 }
        public static var weightStrong: Int { TesseraTheme.weight("strong") ?? 500 }
        public static var weightSemibold: Int { TesseraTheme.weight("semibold") ?? 600 }
        public static var weightBold: Int { TesseraTheme.weight("bold") ?? 700 }
    }

    /// Resolved typography metrics for a `TextRole` at a specific `SizeClass`.
    public struct TypeMetrics: Sendable, Hashable {
        public let size: CGFloat
        public let lineHeight: CGFloat
        public let tracking: CGFloat
        public let font: String?
        public let weight: Int?
        public let uppercase: Bool
        public let numeric: Bool

        public init(
            size: CGFloat,
            lineHeight: CGFloat,
            tracking: CGFloat,
            font: String? = nil,
            weight: Int? = nil,
            uppercase: Bool = false,
            numeric: Bool = false
        ) {
            self.size = size
            self.lineHeight = lineHeight
            self.tracking = tracking
            self.font = font
            self.weight = weight
            self.uppercase = uppercase
            self.numeric = numeric
        }
    }

    /// Resolves typography metrics for a named text role (`"body"`, `"caption"`, `"label"`, `"code"`, etc.).
    public static func textMetrics(_ role: String, _ sizeClass: SizeClass, theme: ThemeID = .root) -> TypeMetrics {
        guard let spec = text(role, theme: theme) ?? text("body", theme: theme) else {
            return TypeMetrics(size: 14, lineHeight: 20, tracking: 0)
        }
        return TypeMetrics(
            size: spec.size(for: sizeClass),
            lineHeight: spec.lineHeight(for: sizeClass),
            tracking: spec.tracking(for: sizeClass) ?? 0,
            font: spec.font,
            weight: spec.weight,
            uppercase: spec.uppercase,
            numeric: spec.numeric
        )
    }

    /// Elevation shadow layers matching `hazelTokens.shadow`.
    public struct ShadowLayer: Sendable, Hashable {
        public let x: CGFloat
        public let y: CGFloat
        public let blur: CGFloat
        public let spread: CGFloat
        public let color: RGBA
        public let inset: Bool

        public init(x: CGFloat, y: CGFloat, blur: CGFloat, spread: CGFloat = 0, color: RGBA, inset: Bool = false) {
            self.x = x; self.y = y; self.blur = blur; self.spread = spread; self.color = color; self.inset = inset
        }
    }

    public struct ShadowPair: Sendable, Hashable {
        public let light: [ShadowLayer]
        public let dark: [ShadowLayer]

        public init(light: [ShadowLayer], dark: [ShadowLayer]) {
            self.light = light
            self.dark = dark
        }

        public func layers(for scheme: ColorScheme) -> [ShadowLayer] {
            scheme == .dark ? dark : light
        }
    }

    public static let shadows: [String: ShadowPair] = [
        "control": ShadowPair(
            light: [
                ShadowLayer(x: 0, y: 1, blur: 0, color: RGBA(1, 1, 1, 0.16), inset: true),
                ShadowLayer(x: 0, y: -1, blur: 0, color: RGBA(0, 0, 0, 0.12), inset: true),
                ShadowLayer(x: 0, y: 1, blur: 2, color: RGBA(0, 0, 0, 0.08)),
            ],
            dark: [
                ShadowLayer(x: 0, y: 1, blur: 0, color: RGBA(1, 1, 1, 0.14), inset: true),
                ShadowLayer(x: 0, y: -1, blur: 0, color: RGBA(0, 0, 0, 0.2), inset: true),
                ShadowLayer(x: 0, y: 1, blur: 2, color: RGBA(0, 0, 0, 0.3)),
            ]
        ),
        "xs": ShadowPair(
            light: [ShadowLayer(x: 0, y: 1, blur: 2, color: RGBA(0, 0, 0, 0.04))],
            dark: [ShadowLayer(x: 0, y: 1, blur: 2, color: RGBA(0, 0, 0, 0.3))]
        ),
        "overlay": ShadowPair(
            light: [ShadowLayer(x: 0, y: 1, blur: 2, color: RGBA(0, 0, 0, 0.04))],
            dark: [ShadowLayer(x: 0, y: 1, blur: 2, color: RGBA(0, 0, 0, 0.3))]
        ),
        "sm": ShadowPair(
            light: [
                ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: RGBA(0, 0, 0, 0.06)),
                ShadowLayer(x: 0, y: 1, blur: 3, color: RGBA(0, 0, 0, 0.06)),
            ],
            dark: [
                ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: RGBA(0, 0, 0, 0.3)),
                ShadowLayer(x: 0, y: 1, blur: 3, color: RGBA(0, 0, 0, 0.35)),
            ]
        ),
        "md": ShadowPair(
            light: [
                ShadowLayer(x: 0, y: 2, blur: 4, spread: -2, color: RGBA(0, 0, 0, 0.05)),
                ShadowLayer(x: 0, y: 6, blur: 16, spread: -4, color: RGBA(0, 0, 0, 0.1)),
            ],
            dark: [
                ShadowLayer(x: 0, y: 1, blur: 0, color: RGBA(1, 1, 1, 0.04), inset: true),
                ShadowLayer(x: 0, y: 2, blur: 4, spread: -2, color: RGBA(0, 0, 0, 0.3)),
                ShadowLayer(x: 0, y: 6, blur: 16, spread: -4, color: RGBA(0, 0, 0, 0.45)),
            ]
        ),
        "lg": ShadowPair(
            light: [
                ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: RGBA(0, 0, 0, 0.06)),
                ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: RGBA(0, 0, 0, 0.14)),
            ],
            dark: [
                ShadowLayer(x: 0, y: 1, blur: 0, color: RGBA(1, 1, 1, 0.05), inset: true),
                ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: RGBA(0, 0, 0, 0.4)),
                ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: RGBA(0, 0, 0, 0.6)),
            ]
        ),
        "xl": ShadowPair(
            light: [
                ShadowLayer(x: 0, y: 8, blur: 16, spread: -8, color: RGBA(0, 0, 0, 0.08)),
                ShadowLayer(x: 0, y: 28, blur: 64, spread: -12, color: RGBA(0, 0, 0, 0.22)),
            ],
            dark: [
                ShadowLayer(x: 0, y: 1, blur: 0, color: RGBA(1, 1, 1, 0.06), inset: true),
                ShadowLayer(x: 0, y: 8, blur: 16, spread: -8, color: RGBA(0, 0, 0, 0.45)),
                ShadowLayer(x: 0, y: 28, blur: 64, spread: -12, color: RGBA(0, 0, 0, 0.7)),
            ]
        ),
        "palette": ShadowPair(
            light: [
                ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: RGBA(0.321182, 0.32109, 0.362108, 0.15)),
                ShadowLayer(x: 0, y: 8, blur: 16, spread: -8, color: RGBA(0, 0, 0, 0.08)),
                ShadowLayer(x: 0, y: 28, blur: 64, spread: -12, color: RGBA(0, 0, 0, 0.22)),
            ],
            dark: [
                ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: RGBA(1, 1, 1, 0.085)),
                ShadowLayer(x: 0, y: 1, blur: 0, color: RGBA(1, 1, 1, 0.06), inset: true),
                ShadowLayer(x: 0, y: 8, blur: 16, spread: -8, color: RGBA(0, 0, 0, 0.45)),
                ShadowLayer(x: 0, y: 28, blur: 64, spread: -12, color: RGBA(0, 0, 0, 0.7)),
            ]
        ),
        "sheet-card": ShadowPair(
            light: [
                ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: RGBA(0.035374, 0.035359, 0.044318, 0.05)),
                ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: RGBA(0, 0, 0, 0.06)),
                ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: RGBA(0, 0, 0, 0.14)),
            ],
            dark: [
                ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: RGBA(1, 1, 1, 0.085)),
                ShadowLayer(x: 0, y: 1, blur: 0, color: RGBA(1, 1, 1, 0.05), inset: true),
                ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: RGBA(0, 0, 0, 0.4)),
                ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: RGBA(0, 0, 0, 0.6)),
            ]
        ),
        "dialog": ShadowPair(
            light: [
                ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: RGBA(0.035374, 0.035359, 0.044318, 0.08)),
                ShadowLayer(x: 0, y: 8, blur: 16, spread: -8, color: RGBA(0, 0, 0, 0.08)),
                ShadowLayer(x: 0, y: 28, blur: 64, spread: -12, color: RGBA(0, 0, 0, 0.22)),
            ],
            dark: [
                ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: RGBA(0.980256, 0.980256, 0.980256, 0.1)),
                ShadowLayer(x: 0, y: 1, blur: 0, color: RGBA(1, 1, 1, 0.06), inset: true),
                ShadowLayer(x: 0, y: 8, blur: 16, spread: -8, color: RGBA(0, 0, 0, 0.45)),
                ShadowLayer(x: 0, y: 28, blur: 64, spread: -12, color: RGBA(0, 0, 0, 0.7)),
            ]
        ),
    ]

    /// The active runtime palette overrides. Observable so SwiftUI redraws on theme customization changes;
    /// UIKit bitmap rows listen for `changed`. Readable from any thread.
    public final class Runtime: Observable, @unchecked Sendable {
        public static let shared = Runtime()
        /// Posted on the main thread after the palette changes.
        public static let changed = Notification.Name("TesseraTheme.Runtime.changed")

        private let registrar = ObservationRegistrar()
        private let state = OSAllocatedUnfairLock(initialState: State(palette: .generated))

        private struct State: Sendable {
            var palette: Palette
            var radii: [String: CGFloat] = TesseraTheme.baseRadius
            var revision = 0
        }

        public var revision: Int {
            registrar.access(self, keyPath: \.revision)
            return state.withLock { $0.revision }
        }

        public var palette: Palette {
            registrar.access(self, keyPath: \.revision)
            return state.withLock { $0.palette }
        }

        @MainActor
        public func install(_ palette: Palette) {
            guard state.withLock({ $0.palette }) != palette else { return }
            registrar.withMutation(of: self, keyPath: \.revision) {
                state.withLock { s in
                    s.palette = palette
                    s.radii = TesseraTheme.baseRadius.mapValues { TesseraTheme.scaled($0, by: palette.radiusScale) }
                    s.revision += 1
                }
            }
            NotificationCenter.default.post(name: Self.changed, object: self)
        }

        fileprivate func color(_ name: String) -> Palette.Pair? {
            registrar.access(self, keyPath: \.revision)
            return state.withLock { $0.palette.colors[name] }
        }

        fileprivate var radii: [String: CGFloat] {
            registrar.access(self, keyPath: \.revision)
            return state.withLock { $0.radii }
        }

        fileprivate var radiusScale: Double {
            registrar.access(self, keyPath: \.revision)
            return state.withLock { $0.palette.radiusScale }
        }
    }

    fileprivate static func scaled(_ radius: CGFloat, by scale: Double) -> CGFloat {
        radius >= 9999 ? radius : radius * scale
    }

    public static func scaledRadius(_ radius: CGFloat) -> CGFloat {
        scaled(radius, by: Runtime.shared.radiusScale)
    }

    public static func unscaledRadius(_ radius: CGFloat) -> CGFloat {
        let scale = Runtime.shared.radiusScale
        return radius >= 9999 || scale == 0 ? radius : radius / scale
    }
}

// MARK: - Live Token-Bound Color

/// A semantic color value resolved against both `TesseraTheme.Runtime` (live palette customization)
/// and `@Environment(\.hazelTheme)` (scoped Tessera themes such as `.media`, `.dense`, `.dark`, `.light`).
public struct HazelColor: Sendable, Hashable {
    private enum Storage: Sendable, Hashable {
        case token(String)
        case fixed(TesseraTheme.ThemedColor)
    }

    private let storage: Storage

    public static let clear = HazelColor(storage: .fixed(.clear))

    public static func token(_ name: String) -> HazelColor {
        HazelColor(storage: .token(name))
    }

    public static func fixed(_ color: TesseraTheme.ThemedColor) -> HazelColor {
        HazelColor(storage: .fixed(color))
    }

    public func themedColor(for theme: TesseraTheme.ThemeID = .root) -> TesseraTheme.ThemedColor {
        switch storage {
        case .token(let name): TesseraTheme.resolvedColor(name, theme: theme)
        case .fixed(let value): value
        }
    }

    public func color(for theme: TesseraTheme.ThemeID) -> Color {
        themedColor(for: theme).color
    }

    public var color: Color {
        themedColor(for: .root).color
    }

    public var uiColor: UIColor {
        themedColor(for: .root).uiColor
    }

    public func ui(_ dark: Bool, theme: TesseraTheme.ThemeID = .root) -> UIColor {
        themedColor(for: theme).ui(dark)
    }
}

// MARK: - Scoped Theme & Group Environment

extension EnvironmentValues {
    /// Active scoped Tessera theme (`TesseraTheme.ThemeID`), defaulting to `.root`.
    @Entry public var hazelTheme: TesseraTheme.ThemeID = .root
    /// Active interaction group hover state for `.group(...)` ancestors.
    @Entry public var hazelGroupHovered: Bool = false
}

extension View {
    /// Scopes this subtree to a generated Tessera `ThemeID` (e.g. `.dense`, `.dark`, `.light`, `.media`).
    @ViewBuilder
    public func hazelTheme(_ theme: TesseraTheme.ThemeID) -> some View {
        if let scheme = TesseraTheme.colorScheme(for: theme) {
            environment(\.hazelTheme, theme)
                .environment(\.colorScheme, scheme)
        } else {
            environment(\.hazelTheme, theme)
        }
    }
}
