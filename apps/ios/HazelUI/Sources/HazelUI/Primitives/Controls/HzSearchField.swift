import SwiftUI

// Owned by lane S2. `ts:searchField`: a leading search icon and a `TextField` with the revision pair.
// Return submits; Escape (hardware keyboard) clears through the same `change` path as typing.
// `submitLabel` (`p5-submit-label`) names the return key, `search` when unset.
struct HzSearchField: View {
    let tree: Tree
    let node: Node
    @State private var input = RevisionedText()
    @FocusState private var focused: Bool
    @State private var hovering = false
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
        let s = HazelControlStyles.searchField.styles(
            ["icon", "input"], options: node.options(["appearance", "width"]),
            states: hovering ? [.hover] : [], sizeClass: sizeClass)
        let root = s[""]!, icon = s["icon"]!, field = s["input"]!
        let placeholder = node.string("placeholder") ?? ""

        HStack(spacing: root.gap ?? 0) {
            if icon.hidden != true {
                ControlIcon(name: "search", size: icon.size ?? 16, color: icon.color?.color ?? .secondary)
            }
            TextField(text: input.binding, selection: $input.selection,
                      prompt: Text(placeholder).foregroundStyle(TesseraTheme.resolvedColor(TesseraTheme.Colors.muted_fg).color)) {
                Text(node.string("label") ?? (placeholder.isEmpty ? "Search" : placeholder))
            }
            .font(field.controlFont(sizeClass))
            .foregroundStyle(field.color?.color ?? .primary)
            .frame(minHeight: field.lineHeight(sizeClass))
            .padding(.vertical, field.paddingY ?? 0)
            .frame(maxWidth: .infinity)
            .textInputAutocapitalization(.never)
            .submitLabel(FieldSubmit.label(node, default: "search"))
            .focused($focused)
            .onSubmit {
                FieldSubmit.run(tree, node, default: "search", submit: input.submit, focused: $focused)
            }
            .onKeyPress(.escape) {
                guard !input.text.isEmpty else { return .ignored }
                input.type("")
                return .handled
            }
        }
        .hzControlBox(root, scheme)
        .frame(width: root.width?.pointsValue)
        .layoutValue(key: HzFlow.MeasureWithinLine.self, value: node.string("width") == "regular" && sizeClass == .compact)
        .hzFocusRing(focused, root.shape)
        .onHover { hovering = $0 }
        .accessibilityElement(children: .contain)
        .hzTextControl(tree, node, input, focused: $focused)
    }
}
