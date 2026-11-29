import SwiftUI

// Owned by lane S2. `hz:button`: a SwiftUI `Button` drawn from the button recipe (variant, size,
// iconOnly, circle; selected, pressed and hover states). `loading` keeps it focusable but swallows presses,
// and draws a spinner as its icon: in the icon's place, or with no icon over the label, which keeps its room.
// `removable` adds the trailing remove mark (a filter chip, a tag): a tap on it, or the accessibility
// action Remove, raises `remove` instead of `press`.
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
            label: label, icon: node.string("icon"), options: options, flags: flags, states: states,
            sizeClass: HazelTheme.SizeClass(horizontalSizeClass), scheme: scheme,
            onRemove: removable ? remove : nil))
        .disabled(disabled)
        .focused($focused)
        .accessibilityLabel(label)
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
                ["icon", "remove"], options: face.options, flags: face.flags, states: states,
                sizeClass: face.sizeClass)
            let root = s[""]!, icon = s["icon"]!, remove = s["remove"]!
            let iconOnly = face.flags.contains("iconOnly")
            let loading = face.states.contains(.loading)
            // The spinner is the label's ink, not the icon's muted one: its ring is already a quarter of it.
            let spinner = LoadingArc(size: icon.size ?? 16, color: root.color?.color ?? .primary)
            // With no icon it sits over the label and the mark, which keep their room: the width holds.
            let over = loading && face.icon == nil
            return HStack(spacing: root.gap ?? 0) {
                if let name = face.icon {
                    Group {
                        if loading {
                            spinner
                        } else {
                            ControlIcon(name: name, size: icon.size ?? 16, color: (icon.color ?? root.color)?.color ?? .primary)
                        }
                    }
                    .padding(.horizontal, -(icon.bleedX ?? 0))
                }
                if !iconOnly, !face.label.isEmpty {
                    Text(face.label).hzText(root, face.sizeClass).lineLimit(1).fixedSize().opacity(over ? 0 : 1)
                }
                if face.onRemove != nil {
                    ControlIcon(name: "close", size: remove.size ?? 16, color: (remove.color ?? root.color)?.color ?? .primary)
                        .padding(.horizontal, -(remove.bleedX ?? 0))
                        .opacity(over ? 0 : 1)
                        .accessibilityHidden(true)
                }
            }
            .overlay { if over { spinner } }
            .hzSize(root)
            .hzControlBox(root, face.scheme)
            .overlay(alignment: .trailing) {
                // The remove mark takes touches from the button's whole end (its height, out to its
                // edge, in to half the gap before the mark): as large as it can be without leaving
                // the button, whose own press is everything before it.
                if let onRemove = face.onRemove {
                    let mark = (remove.size ?? 16) - (remove.bleedX ?? 0)
                    Color.clear
                        .frame(width: (root.borderWidth ?? 0) + (root.paddingX ?? 0) + mark + (root.gap ?? 0) / 2)
                        .contentShape(Rectangle())
                        .highPriorityGesture(TapGesture().onEnded { onRemove() })
                        .accessibilityHidden(true)
                }
            }
            .onHover { hovering = $0 }
            .animation(controlAnimation(root, reduceMotion: reduceMotion), value: states)
        }
    }
}

/// The web's loading spinner (`overlays/spinner.ts`): a ring at a quarter of the ink under a quarter
/// arc that turns. Still under Reduce Motion, as there, and where motion is off (snapshots).
private struct LoadingArc: View {
    let size: CGFloat
    let color: Color
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The web's `animate-spin`: one linear turn a second (`HAZEL-GAP(motion-spin)`, not a named motion yet).
    private static let period: Double = 1

    var body: some View {
        let still = !HazelMotion.enabled || HazelMotion.reduced(reduceMotion)
        // The web's 24-unit box: a stroke of 3 on a radius of 9.
        let stroke = size / 8
        TimelineView(.animation(paused: still)) { timeline in
            let seconds = timeline.date.timeIntervalSinceReferenceDate
            let turn = still ? 0 : seconds.truncatingRemainder(dividingBy: Self.period) / Self.period
            ZStack {
                Circle().stroke(color.opacity(0.25), lineWidth: stroke)
                // At rest the arc is the top right quarter, as the web draws it.
                Circle().trim(from: 0, to: 0.25)
                    .stroke(color, style: StrokeStyle(lineWidth: stroke, lineCap: .round))
                    .rotationEffect(.degrees(360 * turn - 90))
            }
            .padding(stroke)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
