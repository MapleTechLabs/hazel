import SwiftUI

// `ts:sheet` on iOS (lane S3): a system sheet, with medium and large detents in the compact size class
// and a form sheet in the regular one. Its title row has a close button; it and a swipe down raise
// `dismiss`, and the sheet closes when the view sets `open` false. In place it draws the panel.
// Presented sheets use native motion. Inline panels use their linked placement and size class.
// `p5-sheet-detents`: on compact `detent` sets its height: `fit` its content's (measured; `medium`
// until measured), `medium` half the screen and draggable to `large`, `large` the whole height. The
// regular size class keeps its form sheet. `persistent` turns off the swipe down (`dismiss` comes only
// from the sheet's own buttons).
extension EnvironmentValues {
    @Entry var hzOverlayViewport: CGSize?
}

struct HzSheet: View {
    @Environment(\.hzOverlayViewport) private var viewport
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    /// The content's height for the `fit` detent, measured once presented.
    @State private var fitHeight: CGFloat = 0

    /// The web's renderer-owned 34rem (`focus/surface.ts`): a wide screen centres the sheet.
    var regularWidth: CGFloat {
        switch node.string("width") {
        case "narrow": 520
        case "wide": 640
        default: 544
        }
    }

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let options = node.options(["chrome", "placement"])
        if node.overlayInPlace {
            if node[prop: "open"]?.bool == true {
                VStack(spacing: 0) {
                    let gutter = TesseraTheme.space["6"] ?? 0
                    if sizeClass == .regular, node.string("placement") == "top" {
                        // In-place presentation shares the Web panel's 20vh search offset.
                        Color.clear.frame(height: gutter + (viewport?.height ?? 0) / 5)
                    } else {
                        Spacer(minLength: gutter)
                    }
                    SheetBody(tree: tree, node: node, sizeClass: sizeClass)
                        .hzOverlayPanel(TesseraTheme.Recipes.sheet.style(part: "panel", options: options, sizeClass: sizeClass))
                        .hzEnter("sheet", part: "panel", sizeClass: sizeClass, options: options)
                        .frame(maxWidth: sizeClass == .regular ? regularWidth : nil)
                }
                .frame(maxWidth: .infinity)
                .hzOverlayScrim("sheet", sizeClass)
            }
        } else {
            Color.clear.frame(width: 0, height: 0)
                .sheet(isPresented: overlayDismissBinding(tree, node, node[prop: "open"]?.bool == true)) {
                    let panel = TesseraTheme.Recipes.sheet.style(part: "panel", options: options, sizeClass: sizeClass)
                    Group {
                        if node[prop: "fill"]?.bool == true {
                            // `fill`: the content has the sheet's height and scrolls itself.
                            SheetBody(tree: tree, node: node, sizeClass: sizeClass)
                                .hzBox(panel.merged(TesseraTheme.Style(background: TesseraTheme.Colors.clear, baseRadius: 0)))
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                        } else {
                            ScrollView {
                                SheetBody(tree: tree, node: node, sizeClass: sizeClass)
                                    .hzBox(panel.merged(TesseraTheme.Style(background: TesseraTheme.Colors.clear, baseRadius: 0)))
                                    .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { fitHeight = $0.rounded(.up) }
                            }
                            .scrollBounceBehavior(.basedOnSize)
                        }
                    }
                    .frame(maxWidth: sizeClass == .regular ? regularWidth : nil)
                    .presentationDetents(detents(sizeClass))
                    .interactiveDismissDisabled(node[prop: "persistent"]?.bool == true)
                    .presentationSizing(.form)
                    .presentationDragIndicator(node.presentation.dragIndicator ?? .visible)
                    .hzPresentationBackground(panel)
                }
        }
    }
}

extension HzSheet {
    /// The detents for `detent` on compact; the regular size class's form sheet has the one.
    func detents(_ sizeClass: TesseraTheme.SizeClass) -> Set<PresentationDetent> {
        guard sizeClass == .compact else { return [.large] }
        if let requested = node.presentation.detents { return requested }
        switch node[prop: "detent"]?.string {
        case "medium": return [.medium, .large]
        case "large": return [.large]
        // `fill` has no height of its own to fit: it takes the whole sheet.
        case _ where node[prop: "fill"]?.bool == true: return [.large]
        // `fit`, the default: the content's height (the system caps it under the status bar).
        default: return fitHeight > 0 ? [.height(fitHeight)] : [.medium]
        }
    }
}

/// The title row and the children, as the sheet's panel lays them out (also a `compactSheet`
/// popover's: its `title` and `dismiss` are the same props and event).
struct SheetBody: View {
    let tree: Tree
    let node: Node
    let sizeClass: TesseraTheme.SizeClass

    var onClose: (() -> Void)? = nil

    func close() {
        if let onClose { onClose() }
        else { tree.fire(node.id, "dismiss") }
    }

    var body: some View {
        let recipe = TesseraTheme.Recipes.sheet
        let panel = recipe.style(part: "panel", options: node.options(["chrome", "placement"]), sizeClass: sizeClass)
        let header = recipe.style(part: "header", sizeClass: sizeClass)
        let title = recipe.style(part: "title", sizeClass: sizeClass)
        let content = recipe.style(part: "content", sizeClass: sizeClass)
        VStack(alignment: .leading, spacing: panel.rowGap ?? 0) {
            if node.string("chrome") != "none" {
                HStack(spacing: header.gap ?? 0) {
                    if let text = node.overlayText("title") {
                        Text(text).hzText(title, sizeClass).lineLimit(1).accessibilityAddTraits(.isHeader)
                    }
                    Spacer(minLength: 0)
                    OverlayCloseButton(style: recipe.style(part: "close", sizeClass: sizeClass), label: "Close") { close() }
                }
            }
            VStack(alignment: .leading, spacing: content.rowGap ?? 0) { ChildrenView(tree: tree, node: node) }
                .frame(maxHeight: node[prop: "fill"]?.bool == true ? .infinity : nil, alignment: .top)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
