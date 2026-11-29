import SwiftUI

// Owned by lane S2. `hz:button`: a SwiftUI `Button` drawn from the button recipe (variant, size,
// iconOnly, circle; selected, pressed and hover states). `loading` keeps it focusable but swallows presses.
// `removable` adds the trailing remove mark (a filter chip, a tag): a tap on it, or the accessibility
// action Remove, raises `remove` instead of `press`. `detail` is a quieter run before the label
// (`Sort` Priority, `Owner is` Mine); `trailingIcon` follows the label (a menu trigger's chevron).
struct HzButton: View {
    let tree: Tree
    let node: Node
    @FocusState private var focused: Bool
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let label = node.string("label") ?? ""
        let loading = node.flag("loading"), disabled = node.flag("disabled")
        var options: [String: String] = [:]
        if let variant = node.string("variant") { options["variant"] = variant }
        if let size = node.string("size") { options["size"] = size }
        var flags: Set<String> = []
        if node.flag("iconOnly") { flags.insert("iconOnly") }
        if node.flag("circle") { flags.insert("circle") }
        var states: Set<HazelTheme.State> = []
        if disabled { states.insert(.disabled) }
        if loading { states.insert(.loading) }
        // `chip`'s on state (`filter-chip`), the web's `aria-pressed`.
        let selected = node.flag("selected")
        if selected { states.insert(.selected) }
        let removable = node.flag("removable")
        let remove = { if !loading, !disabled { tree.fire(node.id, "remove") } }

        return Button {
            if !loading { tree.fire(node.id, "press") }
        } label: {
            EmptyView()
        }
        .buttonStyle(ButtonFace(
            label: label, icon: node.string("icon"), detail: node.string("detail"),
            trailingIcon: node.string("trailingIcon"), options: options, flags: flags, states: states,
            sizeClass: HazelTheme.SizeClass(horizontalSizeClass), scheme: scheme,
            onRemove: removable ? remove : nil))
        .disabled(disabled)
        .focused($focused)
        .accessibilityLabel([node.string("detail"), label].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " "))
        .accessibilityAddTraits(loading ? [.updatesFrequently] : [])
        .accessibilityAddTraits(selected ? [.isSelected] : [])
        .modifier(RemoveAction(action: removable ? remove : nil))
        .hazelCommands(tree, node) { name, _ in
            guard name == .focus else { throw CommandError("hz:button does not handle \(name.rawValue)") }
            focused = true
            return nil
        }
    }
}

/// A removable button's accessibility action Remove (the mark itself is hidden from VoiceOver).
private struct RemoveAction: ViewModifier {
    let action: (() -> Void)?

    func body(content: Content) -> some View {
        if let action {
            content.accessibilityAction(named: "Remove", action)
        } else {
            content
        }
    }
}

/// The button's look, as a `ButtonStyle` so the press state comes from the system.
struct ButtonFace: ButtonStyle {
    let label: String
    let icon: String?
    var detail: String? = nil
    var trailingIcon: String? = nil
    let options: [String: String]
    let flags: Set<String>
    let states: Set<HazelTheme.State>
    let sizeClass: HazelTheme.SizeClass
    let scheme: ColorScheme
    /// Set when the button is `removable`: its trailing mark raises this, not the press.
    var onRemove: (() -> Void)? = nil

    func makeBody(configuration: Configuration) -> some View {
        Face(face: self, pressed: configuration.isPressed)
    }

    private struct Face: View {
        let face: ButtonFace
        let pressed: Bool
        @State private var hovering = false
        @Environment(\.accessibilityReduceMotion) private var reduceMotion

        var body: some View {
            var states = face.states
            if pressed { states.insert(.pressed) }
            if hovering { states.insert(.hover) }
            let s = HazelTheme.Recipes.button.styles(
                ["icon", "detail", "label", "trailingIcon", "remove"], options: face.options, flags: face.flags,
                states: states, sizeClass: face.sizeClass)
            let root = s[""]!, icon = s["icon"]!, remove = s["remove"]!, trailing = s["trailingIcon"]!
            let label = root.merged(s["label"]!), detail = root.merged(s["detail"]!)
            let iconOnly = face.flags.contains("iconOnly")
            let named = !iconOnly && !face.label.isEmpty
            // A filter chip's remove mark is its own half: full height, after a hairline (`choice-styles.ts`).
            let split = face.options["variant"] == "filter"
            return HStack(spacing: root.gap ?? 0) {
                if let name = face.icon {
                    ControlIcon(name: name, size: icon.size ?? 16, color: (icon.color ?? root.color)?.color ?? .primary)
                        .padding(.horizontal, -(icon.bleedX ?? 0))
                }
                if named, let text = face.detail, !text.isEmpty {
                    Text(text).hzText(detail, face.sizeClass).lineLimit(1).fixedSize()
                }
                if named {
                    if label.truncate == true {
                        Text(face.label).hzText(label, face.sizeClass).lineLimit(1).truncationMode(.tail)
                    } else {
                        Text(face.label).hzText(label, face.sizeClass).lineLimit(1).fixedSize()
                    }
                }
                if let name = face.trailingIcon {
                    ControlIcon(name: name, size: trailing.size ?? 12, color: (trailing.color ?? root.color)?.color ?? .primary)
                        .padding(.horizontal, -(trailing.bleedX ?? 0))
                }
                if let onRemove = face.onRemove {
                    if split {
                        ControlIcon(name: "close", size: HazelTheme.space["3"] ?? 12, color: (remove.color ?? root.color)?.color ?? .primary)
                            .frame(
                                width: HazelTheme.space[face.sizeClass == .regular ? "7" : "10"] ?? 40,
                                height: max(0, (root.minHeight ?? 32) - 2 * (root.borderWidth ?? 0)))
                            .overlay(alignment: .leading) {
                                Rectangle().fill(HazelTheme.Colors.border.color).frame(width: 1)
                            }
                            .padding(.leading, max(0, (HazelTheme.space["1.5"] ?? 6) - (root.gap ?? 0)))
                            .overlay { RemoveTarget(onRemove: onRemove) }
                            .accessibilityHidden(true)
                    } else {
                        ControlIcon(name: "close", size: remove.size ?? 16, color: (remove.color ?? root.color)?.color ?? .primary)
                            .padding(.horizontal, -(remove.bleedX ?? 0))
                            .overlay { RemoveTarget(onRemove: onRemove) }
                            .accessibilityHidden(true)
                    }
                }
            }
            .hzSize(root)
            .hzControlBox(root, face.scheme)
            .onHover { hovering = $0 }
            .animation(controlAnimation(root, reduceMotion: reduceMotion), value: states)
        }
    }
}

/// A remove mark's tap target: the mark is drawn at its recipe size, the hit area is at least 44pt
/// square around it (`CLAUDE.md`'s touch targets), centred on the mark.
private struct RemoveTarget: View {
    let onRemove: () -> Void

    var body: some View {
        Color.clear
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
            .highPriorityGesture(TapGesture().onEnded { onRemove() })
    }
}
