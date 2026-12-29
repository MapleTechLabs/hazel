import SwiftUI

// Lane S2. The system's switch, or the recipe's checkbox, over the same controlled binding.
// A user action raises change. The model sends the new checked value back.
struct HzToggle: View {
    nonisolated static let mixedSelection: HostFeature = .mixedSelection

    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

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
        let checkbox = node.string("appearance") == "checkbox"
        let label = mixed ? "\(title) · Mixed" : title
        let description = node.string("description")
        let isOn = selection

        Group {
            if !checkbox {
                Toggle(isOn: isOn) {
                    // Outside a Form the switch only responds on its track. Keep the label
                    // tappable without intercepting the switch's own taps or drags.
                    VStack(alignment: .leading, spacing: 2) {
                        Text(label).hzMinContent(label, .body)
                        if let description {
                            Text(description).font(.subheadline).foregroundStyle(.secondary)
                                .hzMinContent(description, .subheadline)
                        }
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
                    .toggleStyle(CheckboxFace(
                        label: title, description: description, mixed: mixed,
                        sizeClass: TesseraTheme.SizeClass(horizontalSizeClass)))
            }
        }
        .disabled(disabled)
    }
}

/// The recipe's row: the box, then the label and description.
private struct CheckboxFace: ToggleStyle {
    let label: String
    let description: String?
    let mixed: Bool
    let sizeClass: TesseraTheme.SizeClass
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        var states: Set<HazelState> = configuration.isOn ? [.selected] : []
        if !isEnabled { states.insert(.disabled) }
        let s = HazelControlStyles.toggle.styles(
            ["text", "label", "description", "control", "box", "mark"],
            options: ["appearance": "checkbox"], flags: mixed ? ["indeterminate"] : [],
            states: states, sizeClass: sizeClass)
        let root = s[""]!, box = s["box"]!, size = box.size ?? 18

        return HStack(alignment: .top, spacing: root.gap ?? 0) {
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
            .frame(minHeight: s["control"]!.minHeight?.pointsValue)
            .accessibilityHidden(true)
            words(s["text"]!, s["label"]!, s["description"]!)
        }
        .frame(maxWidth: root.fill == true ? .infinity : nil, alignment: .leading)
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
        _ text: HazelStyle, _ labelStyle: HazelStyle, _ descriptionStyle: HazelStyle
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
}
