import SwiftUI

// Lane S2. Both the system switch and the recipe use the same controlled binding.
// A user action raises change. The model sends the new checked value back.
struct HzToggle: View {
    nonisolated static let mixedSelection: HostFeature = .mixedSelection

    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var selection: Binding<Bool> {
        Binding(get: { node.flag("checked") && !node.flag("indeterminate") }, set: { next in
            guard tree.node(node.id) === node, !node.flag("disabled") else { return }
            UISelectionFeedbackGenerator().selectionChanged()
            tree.fire(node.id, "change", ["checked": .bool(next)])
        })
    }

    var body: some View {
        let disabled = node.flag("disabled")
        let mixed = node.flag("indeterminate")
        let title = node.string("label") ?? ""
        let checkbox = node.string("style") == "checkbox"
        let label = mixed ? "\(title) · Mixed" : title
        let description = node.string("description")
        let isOn = selection

        Group {
            if node.presentation.mode == .system && !checkbox {
                Toggle(isOn: isOn) {
                    // Outside a Form the switch only responds on its track. Keep the label
                    // tappable without intercepting the switch's own taps or drags.
                    VStack(alignment: .leading, spacing: 2) {
                        Text(label)
                        if let description { Text(description).font(.subheadline).foregroundStyle(.secondary) }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                    .onTapGesture { isOn.wrappedValue.toggle() }
                }
                .toggleStyle(.switch)
                .accessibilityLabel(label)
                .accessibilityHint(description ?? "")
            } else {
                Toggle(label, isOn: isOn)
                    .toggleStyle(ToggleFace(
                        label: checkbox ? title : label, description: description,
                        checkbox: checkbox, mixed: mixed, system: node.presentation.mode == .system,
                        sizeClass: TesseraTheme.SizeClass(horizontalSizeClass), scheme: scheme, reduceMotion: reduceMotion))
            }
        }
        .disabled(disabled)
    }
}

/// The recipe's row: label and description, then the track. Track width and thumb travel are the web
/// renderer's own (`controls/styles.ts`): `space-10`/`space-4` compact, `space-8`/`space-3` regular.
private struct ToggleFace: ToggleStyle {
    let label: String
    let description: String?
    let checkbox: Bool
    let mixed: Bool
    let system: Bool
    let sizeClass: TesseraTheme.SizeClass
    let scheme: ColorScheme
    let reduceMotion: Bool
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        var states: Set<TesseraTheme.State> = configuration.isOn ? [.selected] : []
        if !isEnabled { states.insert(.disabled) }
        let s = TesseraTheme.Recipes.toggle.styles(
            ["text", "label", "description", "control", "thumb", "box", "mark"],
            options: checkbox ? ["style": "checkbox"] : [:], flags: mixed ? ["indeterminate"] : [],
            states: states, sizeClass: sizeClass)
        let root = s[""]!, text = s["text"]!, trackStyle = s["control"]!, thumb = s["thumb"]!
        let compact = sizeClass == .compact
        let width = TesseraTheme.space[compact ? "10" : "8"] ?? 40
        let travel = TesseraTheme.space[compact ? "4" : "3"] ?? 16

        return HStack(alignment: .top, spacing: root.gap ?? 0) {
            if checkbox {
                let box = s["box"]!, size = box.size ?? 18
                ZStack {
                    box.shape.fill(box.background?.color ?? .clear)
                    if let ring = box.ring { box.shape.strokeBorder(ring.color.color, lineWidth: ring.width) }
                    if mixed {
                        Capsule().fill(box.color?.color ?? .white)
                            .frame(width: (s["mark"]!.size ?? 16) * 0.7, height: 1.5)
                    } else if configuration.isOn {
                        ControlIcon(name: "check", size: s["mark"]!.size ?? 16,
                                    color: box.color?.color ?? .white)
                    }
                }
                .frame(width: size, height: size)
                .frame(minHeight: trackStyle.minHeight?.pointsValue)
                .accessibilityHidden(true)
            }
            words(text, s["label"]!, s["description"]!)
            if !checkbox {
                track(on: configuration.isOn, track: trackStyle, thumb: thumb, width: width, travel: travel)
            }
        }
        .frame(maxWidth: root.fill == true ? .infinity : nil, minHeight: system && checkbox ? 44 : nil, alignment: .leading)
        .contentShape(Rectangle())
        .onTapGesture { if isEnabled { configuration.isOn.toggle() } }
        .opacity(root.opacity ?? 1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityHint(description ?? "")
        .accessibilityValue(mixed ? "Mixed" : (configuration.isOn ? "On" : "Off"))
        .accessibilityAddTraits(.isToggle)
        .accessibilityAction { if isEnabled { configuration.isOn.toggle() } }
    }

    private func words(
        _ text: TesseraTheme.Style, _ labelStyle: TesseraTheme.Style, _ descriptionStyle: TesseraTheme.Style
    ) -> some View {
        VStack(alignment: .leading, spacing: text.rowGap ?? text.gap ?? 0) {
            Text(label).hzText(labelStyle, sizeClass).hzMinContent(label, labelStyle, sizeClass)
            if let description {
                Text(description).hzText(descriptionStyle, sizeClass).fixedSize(horizontal: false, vertical: true)
                    .hzMinContent(description, descriptionStyle, sizeClass)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func track(
        on: Bool, track: TesseraTheme.Style, thumb: TesseraTheme.Style, width: CGFloat, travel: CGFloat
    ) -> some View {
        let knob = thumb.size ?? 18, inset = track.paddingX ?? 0
        let face = thumb.shape.fill(thumb.background?.color ?? .white)
            .frame(width: knob, height: knob)
            .hzShadow(thumb.shadow, thumb.shape, scheme)
            .offset(x: on ? travel : 0)
        return face
            .frame(width: width - 2 * inset, alignment: .leading)
            .padding(.horizontal, inset)
            .padding(.vertical, track.paddingY ?? 0)
            .background(track.shape.fill(track.background?.color ?? .clear))
            // The track's edge (`ring`), inside it as the web's inset ring.
            .overlay { if let ring = track.ring { track.shape.strokeBorder(ring.color.color, lineWidth: ring.width) } }
            .animation(controlAnimation(track, reduceMotion: reduceMotion), value: on)
    }
}
