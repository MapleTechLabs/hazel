import SwiftUI

// Owned by lane S2. `ts:select`: a labelled system menu (a menu-style `Picker`) under a control drawn
// from the select recipe. A choice raises `change {value}`; what shows always follows the Model's
// `value`, and the placeholder shows while it matches no option.
struct HzSelect: View {
    nonisolated static let searchAndCreate: HostFeature = .searchAndCreate

    let tree: Tree
    let node: Node
    @State private var choosing = false
    @State private var query = ""
    @State private var hovering = false
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.colorScheme) private var scheme

    struct Choice: Decodable, Hashable { let value: String, label: String, description: String? }

    var choices: [Choice] { (try? node.props["options"]?.decode([Choice].self)) ?? [] }

    func results(for text: String) -> [Choice] {
        choices.filter { text.isEmpty || $0.label.range(of: text, options: [.caseInsensitive, .diacriticInsensitive], locale: .current) != nil
            || $0.description?.range(of: text, options: [.caseInsensitive, .diacriticInsensitive], locale: .current) != nil }
    }

    var selection: Binding<String> {
        Binding(get: { node.string("value") ?? "" }, set: { next in
            guard tree.node(node.id) === node, !node.flag("disabled"), next != node.string("value"),
                  choices.contains(where: { $0.value == next }) else { return }
            tree.fire(node.id, "change", ["value": .string(next)])
        })
    }

    func search(_ text: String) {
        if tree.node(node.id) === node, !node.flag("disabled"), tree.handles(node.id, "query") {
            tree.fire(node.id, "query", ["text": .string(text)])
        }
    }

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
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
                } else if node.flag("searchable") || tree.slot("footer", of: node) != nil {
                    Button { choosing = true } label: { face }
                        .buttonStyle(.plain)
                        .sheet(isPresented: $choosing, onDismiss: { query = "" }) {
                            NavigationStack {
                                List {
                                    ForEach(results(for: query), id: \.value) { choice in
                                        Button(choice.label) {
                                            selection.wrappedValue = choice.value
                                            choosing = false
                                        }
                                    }
                                    SlotView(tree: tree, node: node, name: "footer")
                                        .environment(\.hzSelectSheet, $choosing)
                                }
                                .searchable(text: $query)
                                .navigationTitle(label)
                                .toolbar { Button("Cancel") { choosing = false } }
                            }
                        }
                        .onChange(of: query) { _, text in
                            search(text)
                        }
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
