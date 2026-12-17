import Foundation
import HazelUI
import JavaScriptCore
import os
import UIKit

/// The app's theme (`script/theme.ts`, `__native.shell.theme`): the preference the script last applied,
/// kept in UserDefaults with the palette it resolved to, and what it draws: the palette HazelUI's tokens
/// read (`TesseraTheme.Runtime`) and the display mode on every window. The script owns the derivation;
/// this only keeps and draws its result, so a relaunch draws the theme before the script runs.
@MainActor
enum ThemeSettings {
    nonisolated static let log = Logger(subsystem: "sh.hazel.app", category: "theme")

    nonisolated private static let preferenceKey = "HazelThemePreference"
    nonisolated private static let paletteKey = "HazelThemePalette"

    /// At launch, before the first frame: the kept palette and mode, else the default theme.
    static func restore() {
        let kept = UserDefaults.standard.data(forKey: paletteKey).flatMap(TesseraTheme.Palette.init(json:))
        TesseraTheme.Runtime.shared.install(kept ?? TesseraTheme.defaultPalette)
        mode = stored.map(Self.mode(of:)) ?? .unspecified
        // Windows made later (the scene's, a toast's) take the mode as they appear.
        windowObserver = NotificationCenter.default.addObserver(
            forName: UIWindow.didBecomeVisibleNotification, object: nil, queue: .main
        ) { note in
            let window = note.object as? UIWindow
            MainActor.assumeIsolated { window?.overrideUserInterfaceStyle = mode }
        }
    }

    /// Draws and keeps a preference the script resolved (`ShellTheme.apply`).
    static func apply(preference: String, palette: String) {
        guard let data = palette.data(using: .utf8), let resolved = TesseraTheme.Palette(json: data) else {
            log.error("[theme] palette not applied: malformed")
            return
        }
        UserDefaults.standard.set(preference, forKey: preferenceKey)
        UserDefaults.standard.set(data, forKey: paletteKey)
        TesseraTheme.Runtime.shared.install(resolved)
        mode = mode(of: preference)
    }

    /// The preference last applied, as the script wrote it.
    nonisolated static var stored: String? { UserDefaults.standard.string(forKey: preferenceKey) }

    private static var windowObserver: NSObjectProtocol?

    /// `system` follows the device (no override); `light` and `dark` hold every window to one.
    private static var mode: UIUserInterfaceStyle = .unspecified {
        didSet {
            guard mode != oldValue else { return }
            for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
                for window in scene.windows { window.overrideUserInterfaceStyle = mode }
            }
        }
    }

    private static func mode(of preference: String) -> UIUserInterfaceStyle {
        let object = preference.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        return switch object?["mode"] as? String {
        case "light": .light
        case "dark": .dark
        default: .unspecified
        }
    }

    /// `__native.shell.theme` (`script/shell.ts` `ShellTheme`). `stored` answers on the script's thread;
    /// `apply` draws on the main thread.
    nonisolated static func object(in context: JSContext) -> JSValue {
        let stored: @convention(block) () -> Any = { Self.stored.map { $0 as Any } ?? NSNull() }
        let apply: @convention(block) (String, String) -> Void = { preference, palette in
            DispatchQueue.main.async { MainActor.assumeIsolated { Self.apply(preference: preference, palette: palette) } }
        }
        let object = JSValue(newObjectIn: context)!
        object.setObject(stored, forKeyedSubscript: "stored" as NSString)
        object.setObject(apply, forKeyedSubscript: "apply" as NSString)
        return object
    }
}
