import SwiftUI

// `ts:dialog` on iOS (lane S3). With no children it is the system's own: an alert, or a confirmation
// dialog when `destructive`, whose buttons are the `actions` slot's buttons and actions (a press fires
// theirs). With children it is a fitted form sheet drawing the panel. Dismissing raises `dismiss`.
// Presented, the system's own transitions play; the recipe's `riseIn`/`scaleIn` play in place.
struct HzDialog: View {
    nonisolated static let secondaryAction: HostFeature = .secondaryAction

    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    /// Set when one of the system buttons was pressed, so its closing is not also a `dismiss`.
    @State private var pressed = false

    /// The web's renderer-owned 28rem (`focus/surface.ts`): a dialog never spans a wide screen.
    private static let maxWidth: CGFloat = 448

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let panel = TesseraTheme.Recipes.dialog.style(part: "panel", sizeClass: sizeClass)
        if node.overlayInPlace {
            if node[prop: "open"]?.bool == true {
                // A phone's dialog rises in, a wide screen's scales in (`regular`); the scrim fades.
                DialogBody(tree: tree, node: node, sizeClass: sizeClass)
                    .hzOverlayPanel(panel)
                    .hzEnter("dialog", part: "panel", sizeClass: sizeClass)
                    .frame(maxWidth: Self.maxWidth)
                    .padding(TesseraTheme.space["6"] ?? 0)
                    .frame(maxWidth: .infinity)
                    .hzOverlayScrim("dialog", sizeClass)
            }
        } else if tree.content(of: node).isEmpty {
            systemDialog
        } else {
            Color.clear.frame(width: 0, height: 0)
                .sheet(isPresented: overlayDismissBinding(tree, node, node[prop: "open"]?.bool == true)) {
                    FittedSheet(compact: sizeClass == .compact) {
                        DialogBody(tree: tree, node: node, sizeClass: sizeClass)
                            .hzBox(panel.merged(TesseraTheme.Style(background: TesseraTheme.Colors.clear, baseRadius: 0)))
                    }
                    .presentationSizing(.form.fitted(horizontal: false, vertical: true))
                    .hzPresentationBackground(panel)
                }
        }
    }

    @ViewBuilder private var systemDialog: some View {
        let title = node.overlayText("title") ?? ""
        let open = node[prop: "open"]?.bool == true
        let isPresented = Binding(
            get: { open },
            set: { open in
                guard !open else { return }
                if pressed { pressed = false } else { tree.fire(node.id, "dismiss") }
            }
        )
        let actions = SystemActions(tree: tree, node: node, destructive: node[prop: "destructive"]?.bool == true) { pressed = true }
        let message = node.overlayText("description")
        if node[prop: "destructive"]?.bool == true {
            Color.clear.frame(width: 0, height: 0)
                .confirmationDialog(title, isPresented: isPresented, titleVisibility: .visible) { actions } message: {
                    if let message { Text(message) }
                }
        } else {
            Color.clear.frame(width: 0, height: 0)
                .alert(title, isPresented: isPresented) { actions } message: {
                    if let message { Text(message) }
                }
        }
    }
}

/// The form sheet's height. `presentationSizing(.form.fitted)` fits it on a wide screen only; on a
/// phone the sheet would fill the screen around a short form, so it gets a detent at the content's
/// measured height (the system caps it at the large one) and scrolls what does not fit.
private struct FittedSheet<Content: View>: View {
    let compact: Bool
    @ViewBuilder let content: Content
    @State private var height: CGFloat = 0

    var body: some View {
        if compact {
            ScrollView {
                content.onGeometryChange(for: CGFloat.self, of: \.size.height) { height = $0 }
            }
            .scrollBounceBehavior(.basedOnSize)
            .presentationDetents(height > 0 ? [.height(height)] : [.large])
            .presentationDragIndicator(.visible)
        } else {
            content
        }
    }
}

/// The `actions` slot as system buttons: a `danger` button is destructive and, in a destructive
/// dialog, the first other one is the cancel. A press fires the node's own `press`.
struct SystemActions: View {
    let tree: Tree
    let node: Node
    let destructive: Bool
    let onPress: () -> Void

    private func actions(in slot: String) -> [Node] {
        tree.slot(slot, of: node).map { tree.content(of: $0) } ?? []
    }

    var nodes: [Node] { actions(in: "secondaryActions") + actions(in: "actions") }

    @discardableResult
    func press(_ action: Node) -> Bool {
        guard tree.node(node.id) === node, nodes.contains(where: { $0 === action }),
              !action.flag("disabled"), !action.flag("loading") else { return false }
        onPress()
        return tree.fire(action.id, "press")
    }

    var body: some View {
        let cancel = destructive ? actions(in: "actions").first { $0[prop: "variant"]?.string != "danger" }?.id : nil
        ForEach(nodes, id: \.id) { action in
            let label = action.overlayText("label") ?? tree.text(of: action)
            let role: ButtonRole? = action[prop: "variant"]?.string == "danger" ? .destructive : (action.id == cancel ? .cancel : nil)
            Button(label, role: role) {
                press(action)
            }.disabled(action.flag("disabled") || action.flag("loading"))
        }
    }
}

/// The dialog's panel: title and description, the children, then the actions at the end edge.
private struct DialogBody: View {
    let tree: Tree
    let node: Node
    let sizeClass: TesseraTheme.SizeClass

    var body: some View {
        let recipe = TesseraTheme.Recipes.dialog
        let states: Set<TesseraTheme.State> = node[prop: "destructive"]?.bool == true ? [.destructive] : []
        let panel = recipe.style(part: "panel", sizeClass: sizeClass)
        let header = recipe.style(part: "header", sizeClass: sizeClass)
        let content = recipe.style(part: "content", sizeClass: sizeClass)
        let actions = recipe.style(part: "actions", sizeClass: sizeClass)
        VStack(alignment: .leading, spacing: panel.rowGap ?? 0) {
            VStack(alignment: .leading, spacing: header.rowGap ?? 0) {
                if let title = node.overlayText("title") {
                    Text(title).hzText(recipe.style(part: "title", states: states, sizeClass: sizeClass), sizeClass)
                        .accessibilityAddTraits(.isHeader)
                }
                if let description = node.overlayText("description") {
                    Text(description).hzText(recipe.style(part: "description", sizeClass: sizeClass), sizeClass)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if !tree.content(of: node).isEmpty {
                VStack(alignment: .leading, spacing: content.rowGap ?? 0) { ChildrenView(tree: tree, node: node) }
            }
            if tree.slot("actions", of: node) != nil || tree.slot("secondaryActions", of: node) != nil {
                HStack(spacing: actions.gap ?? 0) {
                    SlotView(tree: tree, node: node, name: "secondaryActions")
                    Spacer(minLength: 0)
                    SlotView(tree: tree, node: node, name: "actions")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
