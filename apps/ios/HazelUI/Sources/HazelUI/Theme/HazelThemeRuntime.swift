import Foundation
import Observation
import os

extension TesseraTheme {
    /// What the app's theme does to the tokens (`packages/ui/src/theme.ts` `ResolvedTheme`): the
    /// colour roles it changes, resolved to sRGB in both appearances, and the radius preset's scale.
    /// The script resolves it (the derivation lives once, in TS); HazelUI only reads it.
    public struct Palette: Sendable, Equatable {
        public struct Pair: Sendable, Equatable {
            public let light: RGBA, dark: RGBA
            public init(light: RGBA, dark: RGBA) { self.light = light; self.dark = dark }
        }

        public var radiusScale: Double
        public var colors: [String: Pair]

        public init(radiusScale: Double, colors: [String: Pair]) {
            self.radiusScale = radiusScale
            self.colors = colors
        }

        /// The tokens' own values: nothing replaced.
        public static let generated = Palette(radiusScale: 1, colors: [:])

        /// The wire form the script sends: `{ radiusScale, colors: { role: [lr, lg, lb, la, dr, dg, db, da] } }`.
        public init?(json: Data) {
            guard let object = try? JSONSerialization.jsonObject(with: json) as? [String: Any],
                  let scale = (object["radiusScale"] as? NSNumber)?.doubleValue, scale.isFinite, scale > 0,
                  let colors = object["colors"] as? [String: [NSNumber]]
            else { return nil }
            var pairs: [String: Pair] = [:]
            for (name, values) in colors {
                guard values.count == 8 else { return nil }
                let v = values.map(\.doubleValue)
                pairs[name] = Pair(light: RGBA(v[0], v[1], v[2], v[3]), dark: RGBA(v[4], v[5], v[6], v[7]))
            }
            self.init(radiusScale: scale, colors: pairs)
        }
    }

    /// The palette in force, read by every token colour (`ThemedColor.resolved`) and radius. Observable:
    /// a SwiftUI body that reads a colour or radius draws again when the palette changes; UIKit drawing
    /// (bitmap rows) listens for `changed`. Readable from any thread.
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

        /// Bumped on every change: part of what a cached drawing is keyed by (`RowContext.theme`).
        public var revision: Int {
            registrar.access(self, keyPath: \.revision)
            return state.withLock { $0.revision }
        }

        public var palette: Palette {
            registrar.access(self, keyPath: \.revision)
            return state.withLock { $0.palette }
        }

        /// Replaces the palette; a no-op when it is the one in force.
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

        // Static shorthands the generated theme reads.
        static func color(_ name: String) -> Palette.Pair? { shared.color(name) }
        static var radii: [String: CGFloat] { shared.radii }
    }

    /// `full` (and anything past it) stays a pill; every other radius is a multiple of `lg`.
    fileprivate static func scaled(_ radius: CGFloat, by scale: Double) -> CGFloat {
        radius >= 9999 ? radius : radius * scale
    }

    /// A token radius under the theme's preset.
    public static func scaledRadius(_ radius: CGFloat) -> CGFloat {
        scaled(radius, by: Runtime.shared.radiusScale)
    }

    /// The default-preset radius a scaled one came from (a style written back).
    public static func unscaledRadius(_ radius: CGFloat) -> CGFloat {
        let scale = Runtime.shared.radiusScale
        return radius >= 9999 || scale == 0 ? radius : radius / scale
    }
}
