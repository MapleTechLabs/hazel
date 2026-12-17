import SwiftUI

// Owned by lane S2. `ts:select`: a labelled system menu (a menu-style `Picker`) under a control drawn
// from the select recipe. A choice raises `change {value}`; what shows always follows the Model's
// `value`, and the placeholder shows while it matches no option.
struct HzSelect: View {
    let tree: Tree
    let node: Node
    @State private var hovering = false
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.colorScheme) private var scheme

    private struct Choice: Decodable, Hashable { let value: String, label: String }

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
        let choices = (try? node.props["options"]?.decode([Choice].self)) ?? []
        let value = node.string("value")
        let chosen = choices.first { $0.value == value }
        let disabled = node.flag("disabled")
        var states: Set<TesseraTheme.State> = disabled ? [.disabled] : []
        if hovering { states.insert(.hover) }
        let s = TesseraTheme.Recipes.select.styles(
            ["label", "caption", "control", "input", "icon"],
            flags: chosen == nil ? ["placeholder"] : [], states: states, sizeClass: sizeClass)
        let root = s[""]!, labelPart = s["label"]!, control = s["control"]!, input = s["input"]!, icon = s["icon"]!
        let label = node.string("label") ?? ""
        let selection = Binding(get: { value ?? "" }, set: { next in
            if next != value { tree.fire(node.id, "change", ["value": .string(next)]) }
        })

        let face = HStack(spacing: control.gap ?? 0) {
            Text(chosen?.label ?? node.string("placeholder") ?? "")
                .hzText(input, sizeClass)
                .lineLimit(1)
                .padding(.vertical, input.paddingY ?? 0)
                .frame(maxWidth: .infinity, alignment: .leading)
            ControlIcon(name: "chevron-down", size: icon.size ?? 16, color: icon.color?.color ?? .secondary)
                .opacity(icon.opacity ?? 1)
        }
        .hzControlBox(control, scheme)

        return VStack(alignment: .leading, spacing: labelPart.rowGap ?? labelPart.gap ?? 0) {
            if !label.isEmpty { Text(label).hzText(s["caption"]!, sizeClass).opacity(s["caption"]!.opacity ?? 1) }
            Group {
                if disabled {
                    // Outside the menu: the system dims a disabled menu's label, over the recipe's own
                    // disabled look (the `muted` fill and ink).
                    face.accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
                } else {
                    Menu {
                        Picker(label, selection: selection) {
                            ForEach(choices, id: \.self) { Text($0.label).tag($0.value) }
                        }
                        .pickerStyle(.inline)
                    } label: {
                        face
                    }
                    .buttonStyle(.plain)
                    .onHover { hovering = $0 }
                }
            }
            .disabled(disabled)
            .accessibilityLabel(label)
            .accessibilityValue(chosen?.label ?? "")
        }
        .frame(maxWidth: root.fill == true ? .infinity : nil, alignment: .leading)
        .opacity(root.opacity ?? 1)
    }
}
