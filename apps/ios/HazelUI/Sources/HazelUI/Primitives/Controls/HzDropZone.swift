import SwiftUI
import UniformTypeIdentifiers

// Owned by lane S2. `ts:dropZone`: the recipe's dashed region (its icon, label and description) as one
// button. A phone takes no drops from other apps in practice, so the tap is the way in: it raises
// `press`, as the web's click and "browse" do, and the screen opens its picker (`Files.pick`). `files`
// (a drop) is not raised here. `loading` keeps it on screen and readable but swallows taps.
struct HzDropZone: View {
    let tree: Tree
    let node: Node
    @State private var presses = 0
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    var body: some View {
        let label = node.string("label") ?? ""
        let description = node.string("description")
        let loading = node.flag("loading"), disabled = node.flag("disabled")
        var states: Set<TesseraTheme.State> = []
        if disabled { states.insert(.disabled) }
        if loading { states.insert(.loading) }

        return Button {
            guard !loading else { return }
            tree.fire(node.id, "press")
            presses += 1
        } label: {
            EmptyView()
        }
        .buttonStyle(DropZoneFace(
            label: label, description: description, icon: Self.icon(node.string("icon"), accept: node.string("accept")),
            states: states, sizeClass: TesseraTheme.SizeClass(horizontalSizeClass)))
        .disabled(disabled)
        .onDrop(of: [.fileURL, .image, .data], isTargeted: nil) { providers in
            !disabled && !loading && NativeFiles.stage(providers, tree: tree, node: node)
        }
        .accessibilityLabel(label)
        .accessibilityHint(description ?? "")
        .accessibilityAddTraits(loading ? [.updatesFrequently] : [])
        .sensoryFeedback(.impact(weight: .light), trigger: presses)
    }

    /// Its own `icon`, else `image` for an image-only `accept` and `paperclip` for anything else.
    static func icon(_ name: String?, accept: String?) -> String {
        if let name { return name }
        let rules = (accept ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        return !rules.isEmpty && rules.allSatisfy { $0.hasPrefix("image/") } ? "image" : "paperclip"
    }
}

/// The dashed region, tinted while pressed or hovered (the recipe's hover look).
private struct DropZoneFace: ButtonStyle {
    let label: String
    let description: String?
    let icon: String
    let states: Set<TesseraTheme.State>
    let sizeClass: TesseraTheme.SizeClass

    func makeBody(configuration: Configuration) -> some View {
        Face(face: self, pressed: configuration.isPressed)
    }

    private struct Face: View {
        let face: DropZoneFace
        let pressed: Bool
        @State private var hovering = false
        @Environment(\.accessibilityReduceMotion) private var reduceMotion

        var body: some View {
            var states = face.states
            if pressed || hovering { states.insert(.hover) }
            let s = TesseraTheme.Recipes.dropZone.styles(
                ["icon", "text", "label", "description"], states: states, sizeClass: face.sizeClass)
            let root = s[""]!, iconPart = s["icon"]!, text = s["text"]!
            let shape = root.shape
            let width = root.borderWidth ?? 2
            return VStack(spacing: root.gap ?? 0) {
                ControlIcon(name: face.icon, size: iconPart.size ?? 32, color: iconPart.color?.color ?? .secondary)
                    .frame(width: iconPart.size ?? 32, height: iconPart.size ?? 32)
                VStack(spacing: text.gap ?? 0) {
                    Text(face.label).hzText(s["label"]!, face.sizeClass).fixedSize(horizontal: false, vertical: true)
                    if let description = face.description {
                        Text(description).hzText(s["description"]!, face.sizeClass).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .multilineTextAlignment(.center)
            .padding(.horizontal, (root.paddingX ?? 0) + width)
            .padding(.vertical, (root.paddingY ?? 0) + width)
            .frame(maxWidth: root.fill == true ? .infinity : nil)
            .background(shape.fill(root.background?.color ?? .clear))
            .overlay {
                shape.strokeBorder(
                    root.borderColor?.color ?? .secondary,
                    style: StrokeStyle(lineWidth: width, dash: root.borderStyle == .dashed ? [width * 3, width * 2] : []))
            }
            .contentShape(shape)
            .opacity(root.opacity ?? 1)
            .onHover { hovering = $0 }
            .animation(controlAnimation(root, reduceMotion: reduceMotion), value: states)
        }
    }
}
