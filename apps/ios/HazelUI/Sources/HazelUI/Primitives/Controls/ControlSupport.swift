import SwiftUI
import UIKit

// Owned by lane S2. What the controls share beyond `Tree/Styling.swift`: the recipe's border and
// shadows (which `hzBox` leaves out), the monospaced step, the catalog icon, and recipe lookups.

extension TesseraTheme.Recipe {
    /// The root and one part in one call, for a control's current options, flags and states.
    func styles(
        _ parts: [String], options: [String: String] = [:], flags: Set<String> = [],
        states: Set<TesseraTheme.State> = [], sizeClass: TesseraTheme.SizeClass
    ) -> [String: TesseraTheme.Style] {
        var out = ["": style(options: options, flags: flags, states: states, sizeClass: sizeClass)]
        for part in parts {
            out[part] = style(part: part, options: options, flags: flags, states: states, sizeClass: sizeClass)
        }
        return out
    }
}

extension TesseraTheme.Style {
    /// `font(_:)`, except the theme's monospaced step (`Font.monoStep`) draws in the system monospace,
    /// as the web's `font.mono` stack does.
    func controlFont(_ sizeClass: TesseraTheme.SizeClass) -> SwiftUI.Font {
        guard (text ?? .body) == TesseraTheme.Font.monoStep else { return font(sizeClass) }
        let size = TesseraTheme.text(TesseraTheme.Font.monoStep, sizeClass).size
        return .system(size: size, weight: strong == true ? .medium : .regular, design: .monospaced)
    }

    /// The extra space between lines that makes a multi-line field's lines the step's line height.
    func lineSpacing(_ sizeClass: TesseraTheme.SizeClass) -> CGFloat {
        let metrics = TesseraTheme.text(text ?? .body, sizeClass)
        let weight = strong == true ? TesseraTheme.Font.weightStrong : TesseraTheme.Font.weightRegular
        let natural = UIFont(name: weight >= 500 ? "Inter-Medium" : "Inter-Regular", size: metrics.size)?.lineHeight
            ?? UIFont.systemFont(ofSize: metrics.size).lineHeight
        return max(0, lineHeight(sizeClass) - natural)
    }

    var shape: RoundedRectangle { RoundedRectangle(cornerRadius: min(radius ?? 0, 1000), style: .continuous) }
}

extension View {
    /// `hzBox` plus the border (inside the box, as CSS `border-box`) and the recipe's shadow, then the
    /// opacity over all of it.
    func hzControlBox(_ style: TesseraTheme.Style, _ scheme: ColorScheme) -> some View {
        var inner = style
        inner.opacity = nil
        let width = style.borderWidth ?? 0
        return padding(width)
            .hzBox(inner)
            .hzBorder(style)
            .hzShadow(style.shadow, style.shape, scheme)
            .opacity(style.opacity ?? 1)
    }

    /// A shadow pair (`TesseraTheme.ShadowPair`): outer shadows behind the box, masked off its inside so a
    /// clear box shows none through it; inset ones as the band an unblurred offset leaves inside.
    @ViewBuilder func hzShadow(_ pair: TesseraTheme.ShadowPair?, _ shape: RoundedRectangle, _ scheme: ColorScheme) -> some View {
        if let pair {
            let layers = scheme == .dark ? pair.dark : pair.light
            background {
                ZStack {
                    ForEach(Array(layers.enumerated()).filter { !$0.element.inset }, id: \.offset) { _, s in
                        shape.inset(by: -s.spread).fill(Color.black)
                            .shadow(color: Color(uiColor: s.color.uiColor), radius: s.blur / 2, x: s.x, y: s.y)
                    }
                }
                .mask { Rectangle().inset(by: -64).subtracting(shape).fill(style: FillStyle(eoFill: false)) }
                .allowsHitTesting(false)
            }
            .overlay {
                ForEach(Array(layers.enumerated()).filter { $0.element.inset }, id: \.offset) { _, s in
                    shape.subtracting(shape.offset(x: s.x, y: s.y)).fill(Color(uiColor: s.color.uiColor))
                }
                .allowsHitTesting(false)
            }
        } else {
            self
        }
    }

    /// A shadow token (`TesseraTheme.shadows`) by name.
    @ViewBuilder func hzShadow(_ name: String?, _ shape: RoundedRectangle, _ scheme: ColorScheme) -> some View {
        let pair = name.flatMap { TesseraTheme.shadows[$0] }.map { TesseraTheme.ShadowPair(light: $0.light, dark: $0.dark) }
        hzShadow(pair, shape, scheme)
    }

    /// The web's focus outline on a text control: 2pt of `ring` at 70%, just outside the box.
    func hzFocusRing(_ on: Bool, _ shape: RoundedRectangle) -> some View {
        overlay {
            if on { shape.inset(by: -2).strokeBorder(TesseraTheme.Colors.ring.color.opacity(0.7), lineWidth: 2) }
        }
    }
}

/// An icon by vocabulary name (`IconName`) from the shared catalog (`HazelIcon`), in a part's ink.
struct ControlIcon: View {
    let name: String
    let size: CGFloat
    let color: Color

    var body: some View {
        HazelIcon(name: name, size: size).foregroundStyle(color)
    }
}

/// A field's `submitLabel` (`p5-submit-label`): the return key's name, and what Return does. `next`
/// moves focus to the next field on screen (and submits when there is none); `done` submits and
/// closes the keyboard; the rest submit and keep the keyboard up, as Return always has.
@MainActor
enum FieldSubmit {
    static func label(_ node: Node, default fallback: String) -> SubmitLabel {
        switch node.string("submitLabel") ?? fallback {
        case "send": .send
        case "search": .search
        case "go": .go
        case "next": .next
        case "done": .done
        default: .return
        }
    }

    static func run(_ tree: Tree, _ node: Node, default fallback: String, submit: () -> Void,
                    focused: FocusState<Bool>.Binding) {
        switch node.string("submitLabel") ?? fallback {
        case "next" where tree.focusNextField(after: node.id):
            break
        case "done":
            submit()
            focused.wrappedValue = false
        default:
            submit()
            focused.wrappedValue = true
        }
    }
}

extension Node {
    func string(_ key: String) -> String? { props[key]?.string }
    func flag(_ key: String) -> Bool { props[key]?.bool == true }
}

/// A style's press and hover transition (`transition`, eased by `transitionEase`, `out` when unset) as
/// an animation; none under Reduce Motion, which finishes it at once.
@MainActor func controlAnimation(_ style: TesseraTheme.Style, reduceMotion: Bool) -> Animation? {
    controlAnimation(style.transition, ease: style.transitionEase, reduceMotion: reduceMotion)
}

@MainActor func controlAnimation(_ seconds: Double?, ease: String? = nil, reduceMotion: Bool) -> Animation? {
    guard let seconds, !HazelMotion.reduced(reduceMotion), let (a, b, c, d) = TesseraTheme.easing[ease ?? "out"] else { return nil }
    return .timingCurve(a, b, c, d, duration: seconds)
}
