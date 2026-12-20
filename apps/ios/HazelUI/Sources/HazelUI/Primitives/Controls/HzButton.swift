import SwiftUI

extension EnvironmentValues {
    @Entry var hzGhostInk: TesseraTheme.ThemedColor?
    @Entry var hzSelectSheet: Binding<Bool>?
}

// Owned by lane S2. `ts:button`: a SwiftUI `Button` drawn from the button recipe (variant, size,
// iconOnly, circle; selected, pressed and hover states). `loading` keeps it focusable but swallows presses,
// and draws a spinner as its icon: in the icon's place, or with no icon over the label, which keeps its room.
// `removable` adds the trailing remove mark (a filter chip, a tag): a tap on it, or the accessibility
// action Remove, raises `remove` instead of `press`. `detail` is a quieter run before the label
// (`Sort` Priority, `Owner is` Mine); `trailingIcon` follows the label (a menu trigger's chevron).
// `p5-adaptive`: `regularOnly` is not drawn at the compact size class; `compactIconOnly` draws its icon
// alone there (the recipe's `iconOnly`), the label staying its accessibility label.
struct HzButton: View {
    let tree: Tree
    let node: Node
    @FocusState private var focused: Bool
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.colorScheme) private var scheme
    @Environment(\.hzSelectSheet) private var selectSheet

    var body: some View {
        if !node.adaptiveHidden(TesseraTheme.SizeClass(horizontalSizeClass)) { button }
    }

    static func activate(_ tree: Tree, _ node: Node) -> Bool {
        guard tree.node(node.id) === node, !node.flag("disabled"), !node.flag("loading") else { return false }
        return tree.fire(node.id, "press")
    }

    private var button: some View {
        let label = node.string("label") ?? ""
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
        let loading = node.flag("loading"), disabled = node.flag("disabled")
        var options: [String: String] = [:]
        if let variant = node.string("variant") { options["variant"] = variant }
        if let size = node.string("size") { options["size"] = size }
        var flags: Set<String> = []
        if node.flag("iconOnly") { flags.insert("iconOnly") }
        if node.flag("compactIconOnly"), sizeClass == .compact, node.string("icon") != nil { flags.insert("iconOnly") }
        if node.flag("circle") { flags.insert("circle") }
        // A ghost toggle that is on keeps its fill, a ghost destructive draws in danger ink (the recipe's compounds).
        if node.flag("toggle") { flags.insert("toggle") }
        if node.flag("destructive") { flags.insert("destructive") }
        var states: Set<TesseraTheme.State> = []
        if disabled { states.insert(.disabled) }
        if loading { states.insert(.loading) }
        // `chip`'s on state (`filter-chip`), the web's `aria-pressed`.
        let selected = node.flag("selected")
        if selected { states.insert(.selected) }
        let removable = node.flag("removable")
        let remove = { if !loading, !disabled { tree.fire(node.id, "remove") } }

        // The card's direct column stretches its actions. Keep icon-only controls
        // and buttons in explicitly aligned or horizontal groups at intrinsic width.
        let parent = node.parent.flatMap(tree.node)
        let column = parent?.tag == "ts:stack" && (parent?.string("axis") ?? "column") == "column"
            && (parent?.string("align") ?? "stretch") == "stretch"
        let screen = column ? parent?.parent.flatMap(tree.node) : parent
        let cardAction = screen?.tag == "ts:screen" && screen?.string("surface") == "centered"
            && !flags.contains("iconOnly")
        return Button {
            if Self.activate(tree, node) { selectSheet?.wrappedValue = false }
        } label: {
            EmptyView()
        }
        .buttonStyle(ButtonFace(
            label: label, icon: node.string("icon"), detail: node.string("detail"),
            trailingIcon: node.string("trailingIcon"), options: options, flags: flags, states: states,
            sizeClass: sizeClass, scheme: scheme,
            onRemove: removable ? remove : nil, stretch: cardAction))
        .disabled(disabled)
        .focused($focused)
        .accessibilityLabel([node.string("detail"), label].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " "))
        .accessibilityAddTraits(loading ? [.updatesFrequently] : [])
        .accessibilityAddTraits(selected ? [.isSelected] : [])
        .modifier(RemoveAction(action: removable ? remove : nil))
        .hazelCommands(tree, node) { name, _ in
            guard name == .focus else { throw CommandError("ts:button does not handle \(name.rawValue)") }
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
    let states: Set<TesseraTheme.State>
    let sizeClass: TesseraTheme.SizeClass
    let scheme: ColorScheme
    /// Set when the button is `removable`: its trailing mark raises this, not the press.
    var onRemove: (() -> Void)? = nil
    var stretch = false

    func makeBody(configuration: Configuration) -> some View {
        Face(face: self, pressed: configuration.isPressed)
    }

    private struct Face: View {
        let face: ButtonFace
        let pressed: Bool
        @State private var hovering = false
        @Environment(\.hzGhostInk) private var ghostInk
        @Environment(\.accessibilityReduceMotion) private var reduceMotion

        var body: some View {
            var states = face.states
            if pressed { states.insert(.pressed) }
            if hovering { states.insert(.hover) }
            let s = TesseraTheme.Recipes.button.styles(
                ["icon", "detail", "label", "trailingIcon", "remove"], options: face.options, flags: face.flags,
                states: states, sizeClass: face.sizeClass)
            var root = s[""]!
            if face.options["variant"] == "ghost", let ghostInk, !face.flags.contains("destructive"),
               root.background == TesseraTheme.Colors.clear {
                root.color = ghostInk
            }
            let icon = s["icon"]!, remove = s["remove"]!, trailing = s["trailingIcon"]!
            let label = root.merged(s["label"]!), detail = root.merged(s["detail"]!)
            let iconOnly = face.flags.contains("iconOnly")
            let named = !iconOnly && !face.label.isEmpty
            // A filter chip's remove mark is its own half: full height, after a hairline (`choice-styles.ts`).
            let split = face.options["variant"] == "filter"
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
                if named, let text = face.detail, !text.isEmpty {
                    Text(text).hzText(detail, face.sizeClass).lineLimit(1).fixedSize().opacity(over ? 0 : 1)
                }
                if named {
                    Group {
                        if label.truncate == true {
                            Text(face.label).hzText(label, face.sizeClass).lineLimit(1).truncationMode(.tail)
                        } else {
                            Text(face.label).hzText(label, face.sizeClass).lineLimit(1).fixedSize()
                        }
                    }
                    .opacity(over ? 0 : 1)
                }
                if let name = face.trailingIcon {
                    ControlIcon(name: name, size: trailing.size ?? 12, color: (trailing.color ?? root.color)?.color ?? .primary)
                        .padding(.horizontal, -(trailing.bleedX ?? 0))
                        .opacity(over ? 0 : 1)
                }
                if let onRemove = face.onRemove {
                    if split {
                        // The filter chip's remove half: its own full-height tap target, at least 44pt.
                        ControlIcon(name: "close", size: TesseraTheme.space["3"] ?? 12, color: (remove.color ?? root.color)?.color ?? .primary)
                            .frame(
                                width: TesseraTheme.space[face.sizeClass == .regular ? "7" : "10"] ?? 40,
                                height: max(0, (root.minHeight?.pointsValue ?? 32) - 2 * (root.borderWidth ?? 0)))
                            .overlay(alignment: .leading) {
                                Rectangle().fill(TesseraTheme.Colors.border.color).frame(width: 1)
                            }
                            .padding(.leading, max(0, (TesseraTheme.space["1.5"] ?? 6) - (root.gap ?? 0)))
                            .overlay { RemoveTarget(onRemove: onRemove) }
                            .opacity(over ? 0 : 1)
                            .accessibilityHidden(true)
                    } else {
                        ControlIcon(name: "close", size: remove.size ?? 16, color: (remove.color ?? root.color)?.color ?? .primary)
                            .padding(.horizontal, -(remove.bleedX ?? 0))
                            .opacity(over ? 0 : 1)
                            .accessibilityHidden(true)
                    }
                }
            }
            .overlay { if over { spinner } }
            .hzSize(root)
            .frame(maxWidth: face.stretch ? .infinity : nil)
            .hzControlBox(root, face.scheme)
            .overlay(alignment: .trailing) {
                // The plain remove mark takes touches from the button's whole end (its height, out to its
                // edge, in to half the gap before the mark): as large as it can be without leaving the
                // button, whose own press is everything before it. The filter chip's half has its own.
                if let onRemove = face.onRemove, !split {
                    let mark = (remove.size ?? 16) - (remove.bleedX ?? 0)
                    Color.clear
                        .frame(width: (root.borderWidth ?? 0) + (root.paddingX ?? 0) + mark + (root.gap ?? 0) / 2)
                        .contentShape(Rectangle())
                        .highPriorityGesture(TapGesture().onEnded { onRemove() })
                        .accessibilityHidden(true)
                }
            }
            // The contract's press (`MOTION.md`): 0.98 at once, eased back on release, as the web's
            // renderer does. Not while disabled or loading, which take no press.
            .scaleEffect(pressed && !face.states.contains(.disabled) && !loading ? 0.98 : 1)
            .animation(pressed ? nil : controlAnimation(root, reduceMotion: reduceMotion), value: pressed)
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
