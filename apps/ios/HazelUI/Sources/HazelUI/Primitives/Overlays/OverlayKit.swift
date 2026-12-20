import SwiftUI
import UIKit

// What the overlay primitives share (lane S3): menu entries as data, the system menu built from
// them, catalog icons, the panel box, and the rule for drawing an overlay in place.

// MARK: in place

extension Node {
    /// An overlay that is the tree's own root child (a gallery case, a snapshot) has no screen to float
    /// over, so it draws its presented content in place, as the web does in a specimen frame.
    var overlayInPlace: Bool { parent == Tree.rootId }
}

/// A controlled overlay's binding: `open` as the body read it (so the body observes it), and a system
/// dismissal (swipe, outside tap) asks the view to close with `dismiss`; `open` false closes it.
@MainActor
func overlayDismissBinding(_ tree: Tree, _ node: Node, _ open: Bool) -> Binding<Bool> {
    Binding(
        get: { open },
        set: { open in if !open { tree.fire(node.id, "dismiss") } }
    )
}

// MARK: menu entries (`content.ts` `MenuGroups`)

struct OverlayMenuRange: Decodable, Equatable {
    var value: Double
    var min: Double
    var max: Double
    var step: Double
    var valueText: String?
}

struct OverlayMenuGroup: Decodable, Equatable {
    var title: String?
    var entries: [OverlayMenuEntry]
}

struct OverlayMenuEntry: Decodable, Equatable, Identifiable {
    var id: String
    var label: String
    var icon: String?
    var destructive: Bool?
    var disabled: Bool?
    var checked: Bool?
    /// One level of submenu (`menu-submenu`); a submenu's own entries never nest further.
    var entries: [OverlayMenuEntry]?
    /// A slider entry (`MenuRange`): the system menu has no slider, so it shows as its label and value.
    var range: OverlayMenuRange?

    var adjustableRange: OverlayMenuRange? {
        guard disabled != true, entries == nil, let range,
              range.min.isFinite, range.max.isFinite, range.step.isFinite, range.value.isFinite,
              range.max > range.min, range.step > 0, (range.min...range.max).contains(range.value)
        else { return nil }
        return range
    }

    static func groups(_ value: JSONValue?) -> [OverlayMenuGroup] {
        (try? value?.decode([OverlayMenuGroup].self)) ?? []
    }
}

/// The system menu's items for `groups`: a section per group (titled when it has one, separated
/// from the next), a submenu per entry with entries, a check per `checked`; a pick reports its id.
struct OverlayMenuItems: View {
    let groups: [OverlayMenuGroup]
    var adjust: ((OverlayMenuEntry) -> Void)? = nil
    let select: (String) -> Void

    var body: some View {
        ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
            Section {
                ForEach(group.entries, id: \.id) { entry in
                    if let children = entry.entries {
                        Menu {
                            // Submenu ranges are read-only under the native menu contract.
                            ForEach(children, id: \.id) { OverlayMenuItem(entry: $0, select: select, adjust: nil) }
                        } label: {
                            OverlayMenuLabel(entry: entry)
                        }
                        .disabled(entry.disabled == true)
                    } else {
                        OverlayMenuItem(entry: entry, select: select, adjust: adjust)
                    }
                }
            } header: {
                if let title = group.title { Text(title) }
            }
        }
    }
}

private struct OverlayMenuItem: View {
    let entry: OverlayMenuEntry
    let select: (String) -> Void
    let adjust: ((OverlayMenuEntry) -> Void)?

    var body: some View {
        // A native menu delegates adjustment to its presenter.
        if let range = entry.range {
            Button { adjust?(entry) } label: { Text("\(entry.label) · \(range.valueText ?? String(format: "%g", range.value))") }
                .disabled(entry.adjustableRange == nil || adjust == nil)
        } else if let checked = entry.checked {
            Toggle(isOn: Binding(get: { checked }, set: { _ in select(entry.id) })) { OverlayMenuLabel(entry: entry) }
                .disabled(entry.disabled == true)
        } else {
            Button(role: entry.destructive == true ? .destructive : nil) { select(entry.id) } label: {
                OverlayMenuLabel(entry: entry)
            }
            .disabled(entry.disabled == true)
        }
    }
}

private struct OverlayMenuLabel: View {
    let entry: OverlayMenuEntry

    var body: some View {
        if let icon = entry.icon {
            Label { Text(entry.label) } icon: { OverlayIcon.image(icon) }
        } else {
            Text(entry.label)
        }
    }
}

// MARK: icons

/// An icon by its vocabulary name (`options.ts` `iconNames`), from the shared catalog (`HazelIcon`).
enum OverlayIcon {
    static func image(_ name: String) -> Image { Image(hazelIcon: name) }
}

/// An icon part (`itemIcon`, `close`, `buttonIcon`): the catalog icon at the part's size and ink.
struct OverlayPartIcon: View {
    let name: String
    let style: HazelStyle

    var body: some View {
        HazelIcon(name: name, size: style.size).foregroundStyle(style.color?.color ?? Color.primary)
    }
}

// MARK: panels

extension View {
    /// A recipe's floating panel: `hzBox`, plus its hairline border and shadow.
    func hzOverlayPanel(_ style: HazelStyle) -> some View {
        let shape = RoundedRectangle(cornerRadius: min(style.radius ?? 0, 1000), style: .continuous)
        return hzBox(style)
            .overlay {
                if let border = style.borderColor { shape.strokeBorder(border.color, lineWidth: style.borderWidth ?? 1) }
            }
            // On the shape alone: a shadow on the whole panel would shadow every glyph inside it.
            .background { shape.fill(style.background?.color ?? .clear).modifier(OverlayShadow(shadow: style.shadow)) }
            .foregroundStyle(style.color?.color ?? Color.primary)
    }

    /// A presented panel's backing, edge to edge under the system's sheet or popover: the recipe
    /// panel's own fill (`overlay`), so what it holds (a wash, a selected row) stacks as in place.
    func hzPresentationBackground(_ style: HazelStyle) -> some View {
        presentationBackground(style.background?.color ?? .clear)
    }

    /// The scrim a modal specimen sits on (token `scrim`, `overlay-tokens`), fading in with the
    /// recipe's backdrop motion for `tag`.
    func hzOverlayScrim(_ tag: String, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        background { TesseraTheme.resolvedColor(TesseraTheme.Colors.scrim).color.hzEnter(tag, part: "panel", backdrop: true, sizeClass: sizeClass) }
    }
}

/// A theme shadow (`TesseraTheme.ShadowPair`) for the current scheme; inset layers have no SwiftUI form.
struct OverlayShadow: ViewModifier {
    let shadow: TesseraTheme.ShadowPair?
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let layers = shadow.map { scheme == .dark ? $0.dark : $0.light } ?? []
        layers.filter { !$0.inset }.reduce(AnyView(content)) { view, shadow in
            AnyView(view.shadow(color: Color(uiColor: shadow.color.uiColor), radius: shadow.blur / 2, x: shadow.x, y: shadow.y))
        }
    }
}

/// A close or dismiss button: the recipe's `close` part (its box, radius and ink) around the `close`
/// icon at the web's 16pt, washed while pressed, taking touches from 44pt.
struct OverlayCloseButton: View {
    let style: HazelStyle
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) { EmptyView() }
            .buttonStyle(PressStyle { pressed in face(pressed: pressed) })
            .accessibilityLabel(label)
    }

    /// As the web's `[data-ts-part="close"]` under a pointer: the stronger wash and full ink.
    private func face(pressed: Bool) -> some View {
        HazelIcon(name: "close", size: TesseraTheme.space("4"))
            .foregroundStyle(pressed ? TesseraTheme.resolvedColor(TesseraTheme.Colors.fg).color : style.color?.color ?? Color.primary)
            .hzSize(style)
            .background(style.shape.fill(pressed ? TesseraTheme.resolvedColor(TesseraTheme.Colors.wash_strong).color : .clear))
            .hzHitTarget()
    }
}

extension Node {
    /// A text prop, or nil when unset or empty.
    func overlayText(_ key: String) -> String? {
        guard let value = props[key]?.string, !value.isEmpty else { return nil }
        return value
    }
}
