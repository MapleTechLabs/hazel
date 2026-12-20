import SwiftUI

// Owned by lane S2. `ts:textField` (G5's field, moved here): a native `TextField` that owns its text
// while editing and takes Model `value`s by the revision rule (`TextRevisions`). Return submits and
// keeps the keyboard up, so typing goes on into a field the Model cleared. `submitLabel`
// (`p5-submit-label`, `FieldSubmit`) names the return key and what it does.
struct HzTextField: View {
    nonisolated static let protectedEntry: HostFeature = .protectedEntry
    nonisolated static let explicitCopy: HostFeature = .explicitCopy

    let tree: Tree
    let node: Node
    @State private var input = RevisionedText()
    @FocusState private var focused: Bool
    @State private var revealedVersion: Int?
    @State private var hovering = false
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
        let disabled = node.flag("disabled"), readOnly = node.flag("readOnly")
        let error = node.string("error")
        var flags: Set<String> = []
        if readOnly { flags.insert("readOnly") }
        if node.flag("monospace") { flags.insert("monospace") }
        if error != nil { flags.insert("invalid") }
        var states: Set<HazelState> = disabled ? [.disabled] : []
        if hovering { states.insert(.hover) }
        let s = HazelControlStyles.textField.styles(
            ["label", "caption", "required", "control", "prefix", "input", "suffix", "reveal", "copy", "description", "error"],
            flags: flags, states: states, sizeClass: sizeClass)
        // The recipe's `control` is the box; `input` is the text inside it, between optional affixes.
        let control = s["control"]!, field = s["input"]!
        let label = node.string("label") ?? ""

        return FieldLayout(tag: "textField", styles: s, label: label, required: node.flag("required"),
                           description: node.string("description"), error: error, sizeClass: sizeClass) {
            HStack(spacing: control.gap ?? 0) {
                if let prefix = node.string("prefix") { Text(prefix).hzText(s["prefix"]!, sizeClass) }
                let secret = node.flag("secret")
                let revealed = revealedVersion == input.replacement
                let prompt = Text(node.string("placeholder") ?? "").foregroundStyle(TesseraTheme.resolvedColor(TesseraTheme.Colors.muted_fg).color)
                let value = Binding<String>(get: { input.text }, set: { next in
                    guard !readOnly else { return }
                    let limit = node[prop: "maxLength"]?.number.flatMap { Int(exactly: $0) } ?? 0
                    input.type(limit > 0 ? String(next.prefix(limit)) : next)
                })
                Group {
                    if secret && !revealed {
                        SecureField(text: value, prompt: prompt) { Text(label) }
                            .accessibilityValue(Text("Protected"))
                    } else {
                        TextField(text: value, selection: $input.selection, prompt: prompt) { Text(label) }
                    }
                }
                .privacySensitive(secret)
                .keyboardType(keyboard)
                .font(field.controlFont(sizeClass))
                .foregroundStyle(field.color?.color ?? .primary)
                .frame(minHeight: field.lineHeight(sizeClass))
                .padding(.vertical, field.paddingY ?? 0)
                .textInputAutocapitalization(secret || keyboard != .default || node.flag("monospace") ? .never : nil)
                .autocorrectionDisabled(secret || keyboard != .default || node.flag("monospace"))
                .submitLabel(FieldSubmit.label(node, default: "default"))
                .focused($focused)
                .disabled(disabled || (readOnly && secret))
                .onSubmit {
                    FieldSubmit.run(tree, node, default: "default", submit: input.submit, focused: $focused)
                }
                .accessibilityLabel(label)
                .accessibilityIdentifier("ts-textField")
                if secret {
                    FieldAction(label: revealed ? "Hide" : "Reveal", symbol: revealed ? "eye.slash" : "eye", style: s["reveal"]) {
                        revealedVersion = revealed ? nil : input.replacement
                    }
                    .frame(width: 44, height: 44)
                    .frame(height: field.lineHeight(sizeClass) + 2 * (field.paddingY ?? 0))
                    .disabled(disabled)
                }
                if node.flag("copyable"), tree.handles(node.id, "copy") {
                    FieldAction(label: "Copy", symbol: "doc.on.doc", style: s["copy"]) {
                        guard tree.node(node.id) === node, !tree.isRetired(node.id) else { return }
                        tree.fire(node.id, "copy")
                    }
                    .frame(width: 44, height: 44)
                    .frame(height: field.lineHeight(sizeClass) + 2 * (field.paddingY ?? 0))
                    .disabled(disabled)
                }
                if let suffix = node.string("suffix") { Text(suffix).hzText(s["suffix"]!, sizeClass) }
            }
            .hzControlBox(control, scheme)
            .hzFocusRing(focused, control.shape)
            .onHover { hovering = $0 }
            .animation(controlAnimation(control, reduceMotion: reduceMotion), value: hovering)
        }
        .hzTextControl(tree, node, input, focused: $focused)
        .onAppear { if node.flag("autofocus") && !disabled && !readOnly { focused = true } }
        .onChange(of: node.flag("secret")) { revealedVersion = nil }
        .onChange(of: readOnly) { revealedVersion = nil }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in revealedVersion = nil }
        .onDisappear { revealedVersion = nil }
    }

    private var keyboard: UIKeyboardType {
        switch node.string("inputKind") {
        case "url": .URL
        case "email": .emailAddress
        case "number": .decimalPad
        default: .default
        }
    }
}

/// A labelled field's parts (textField, textArea): caption and required marker, the control, then the
/// description and error lines, spaced by the recipe's gaps.
struct FieldLayout<Control: View>: View {
    /// The field's tag, whose recipe gives the error line's enter (`fieldErrorIn`).
    let tag: String
    let styles: [String: HazelStyle]
    let label: String
    let required: Bool
    let description: String?
    let error: String?
    let sizeClass: TesseraTheme.SizeClass
    @ViewBuilder let control: () -> Control

    var body: some View {
        let root = styles[""]!, labelPart = styles["label"]!
        // A column's spacing is the recipe's `rowGap` (the web's `row-gap`); `gap` spaces a row.
        VStack(alignment: .leading, spacing: root.rowGap ?? root.gap ?? 0) {
            VStack(alignment: .leading, spacing: labelPart.rowGap ?? labelPart.gap ?? 0) {
                if !label.isEmpty || required {
                    HStack(spacing: labelPart.gap ?? 0) {
                        if !label.isEmpty {
                            Text(label).hzText(styles["caption"]!, sizeClass).opacity(styles["caption"]!.opacity ?? 1)
                        }
                        if required { Text("*").hzText(styles["required"]!, sizeClass).accessibilityHidden(true) }
                    }
                }
                control()
            }
            if let description {
                Text(description).hzText(styles["description"]!, sizeClass).fixedSize(horizontal: false, vertical: true)
                    .opacity(styles["description"]!.opacity ?? 1)
            }
            if let error {
                Text(error).hzText(styles["error"]!, sizeClass).fixedSize(horizontal: false, vertical: true)
                    .hzEnter(tag, part: "error", sizeClass: sizeClass)
            }
        }
        .frame(maxWidth: root.fill == true ? .infinity : nil, alignment: .leading)
        .opacity(root.opacity ?? 1)
    }
}


/// Explicit controls beside a protected value. Read-only applies to the editor alone.
struct FieldAction: UIViewRepresentable {
    let label: String
    let symbol: String
    var style: HazelStyle? = nil
    let perform: () -> Void

    func makeUIView(context: Context) -> UIButton { UIButton(type: .system) }

    func updateUIView(_ button: UIButton, context: Context) {
        button.isEnabled = context.environment.isEnabled
        button.tintColor = style?.color?.uiColor ?? TesseraTheme.resolvedColor(TesseraTheme.Colors.muted_fg).uiColor
        let config = UIImage.SymbolConfiguration(pointSize: (style?.size ?? 18) * 0.8, weight: .medium)
        button.setImage(UIImage(systemName: symbol, withConfiguration: config), for: .normal)
        button.accessibilityLabel = label
        button.addAction(UIAction(identifier: .init("fieldAction")) { _ in perform() }, for: .touchUpInside)
    }
}
