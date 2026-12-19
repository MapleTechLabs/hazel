import SwiftUI
import UIKit

/// Only pointer-owned presentations close on leave. A tap can keep a touch
/// presentation open, and the model can pin a hovered chip by switching to press.
@MainActor @Observable
final class PopoverActivation {
    private enum Source { case pointer, tap }
    private var source: Source?

    func visible(_ node: Node) -> Bool {
        node.flag("open") && (node.string("trigger") != "hover" || node.overlayInPlace || source != nil)
    }

    enum Region { case anchor, content }
    @ObservationIgnored private var hovered: Set<Region> = []
    @ObservationIgnored private var leave: Task<Void, Never>?

    func hover(_ inside: Bool, region: Region = .anchor, tree: Tree, node: Node) {
        guard tree.node(node.id) === node, !tree.insideRetiredSubtree(node.id),
              node.string("trigger") == "hover", node.flag("open"), !node.overlayInPlace else { return }
        if inside {
            guard region == .anchor || source != nil else { return }
            hovered.insert(region)
            leave?.cancel()
            if source == nil { source = .pointer }
        } else {
            hovered.remove(region)
            guard hovered.isEmpty, source == .pointer else { return }
            // The system presents the panel in another surface across a small gap.
            leave?.cancel()
            leave = Task { [weak self, weak tree, weak node] in
                do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
                guard let self, let tree, let node, !Task.isCancelled,
                      self.source == .pointer, self.hovered.isEmpty, node.string("trigger") == "hover",
                      !tree.insideRetiredSubtree(node.id) else { return }
                self.dismiss(tree: tree, node: node)
            }
        }
    }

    func tap() {
        leave?.cancel()
        source = .tap
    }

    func reset() {
        leave?.cancel()
        leave = nil
        hovered.removeAll()
        source = nil
    }

    func dismiss(tree: Tree, node: Node) {
        guard visible(node), tree.node(node.id) === node else { return }
        reset()
        tree.fire(node.id, "dismiss")
    }
}

// `ts:popover` on iOS (lane S3): a system popover (kept a popover on iPhone too) attached to the
// run `anchorTo` names (a keyed leaf's run, from `RunAnchors`), else the `anchor` slot, else the
// popover's own place. An outside tap raises `dismiss`. Presented, the system popover's own
// transition plays; in place the recipe's `fadeIn`.
// `compactSheet` (`p5-adaptive`): at the compact size class the panel is a system sheet instead, at
// the medium and large detents, under a title row with `title` and a close button (as `ts:sheet`'s);
// a swipe down or the close button raises `dismiss`. The regular size class keeps the popover.
struct HzPopover: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzOverlayViewport) private var viewport
    @Environment(\.hzBarItem) private var barItem
    @State private var activation = PopoverActivation()
    /// The anchor view's frame on screen, so a run's global frame can be made local to it.
    @State private var origin: CGRect = .zero

    /// A presented popover's width on a phone: the screen's, less a margin each side.
    private static var compactWidth: CGFloat {
        let screen = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.screen.bounds.width
        return (screen ?? 390) - 2 * 12
    }

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let panel = TesseraTheme.Recipes.popover.style(part: "panel", sizeClass: sizeClass)
        let open = activation.visible(node)
        let presented = Binding(get: { open }, set: { value in
            if !value { activation.dismiss(tree: tree, node: node) }
        })
        let asSheet = sizeClass == .compact && node[prop: "compactSheet"]?.bool == true
        if asSheet, node.overlayInPlace {
            // The open compact card owns the surface. Its anchor remains behind
            // the modal, outside the panel's bounds and accessibility tree.
            if open {
                let card = TesseraTheme.Recipes.sheet.style(part: "panel", sizeClass: sizeClass)
                compactSheet(sizeClass, activation: activation)
                    .hzOverlayPanel(card)
                    .hzEnter("sheet", part: "panel", sizeClass: sizeClass)
                    .frame(width: viewport.map { max(0, $0.width - 2 * (TesseraTheme.space["2"] ?? 8)) })
            } else {
                SlotView(tree: tree, node: node, name: "anchor")
            }
        } else if asSheet {
            anchor
                .sheet(isPresented: presented) {
                    let card = TesseraTheme.Recipes.sheet.style(part: "panel", sizeClass: sizeClass)
                    ScrollView {
                        compactSheet(sizeClass, activation: activation)
                            .hzBox(card.merged(TesseraTheme.Style(background: TesseraTheme.Colors.clear, baseRadius: 0)))
                    }
                    .onHover { activation.hover($0, region: .content, tree: tree, node: node) }
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
                    .hzPresentationBackground(card)
                }
        } else if node.overlayInPlace {
            // As the web's specimen: open, the anchor sits in the panel above the children.
            if open {
                VStack(alignment: .leading, spacing: panel.rowGap ?? 0) {
                    SlotView(tree: tree, node: node, name: "anchor")
                    PopoverBody(tree: tree, node: node, style: panel)
                }
                .hzOverlayPanel(panel)
                .hzEnter("popover", part: "panel", sizeClass: sizeClass)
            } else {
                SlotView(tree: tree, node: node, name: "anchor")
            }
        } else {
            anchor
                .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { origin = $0 }
                .popover(isPresented: presented, attachmentAnchor: attachment) {
                    PopoverBody(tree: tree, node: node, style: panel)
                        .hzBox(panel.merged(TesseraTheme.Style(background: TesseraTheme.Colors.clear, baseRadius: 0)))
                        // A phone's popover is a card across the screen (Slack's channel menu), not its
                        // content's ideal width: rows would truncate their titles beside a trailing value.
                        .frame(width: sizeClass == .compact ? Self.compactWidth : nil, alignment: .leading)
                        .onHover { activation.hover($0, region: .content, tree: tree, node: node) }
                        .presentationCompactAdaptation(.popover)
                        .hzPresentationBackground(panel)
                }
        }
    }

    func compactSheet(_ sizeClass: TesseraTheme.SizeClass, activation: PopoverActivation) -> SheetBody {
        SheetBody(tree: tree, node: node, sizeClass: sizeClass) {
            activation.dismiss(tree: tree, node: node)
        }
    }

    /// The run `anchorTo` names (`{key, run}`) once its leaf has drawn, in the anchor view's space;
    /// else the anchor's bounds.
    private var attachment: PopoverAttachmentAnchor {
        let to = node[prop: "anchorTo"]?.object
        guard let key = to?["key"]?.string, let run = to?["run"]?.number,
              let index = Int(exactly: run),
              let frame = tree.activeListRun?(key, index) ?? RunAnchors.shared.frame(key: key, run: index)
        else { return .rect(.bounds) }
        return .rect(.rect(frame.offsetBy(dx: -origin.minX, dy: -origin.minY)))
    }

    private struct AnchorPress: Equatable {
        let target: ObjectIdentifier
        let count: Int
    }

    private var anchorPress: AnchorPress? {
        guard node.string("trigger") == "hover", let target = pressTarget else { return nil }
        return AnchorPress(target: ObjectIdentifier(target), count: target.pressCount)
    }

    @ViewBuilder private var anchor: some View {
        interactiveAnchor
            .onHover { activation.hover($0, tree: tree, node: node) }
            // A control owns its own press. Remember it even if the corresponding
            // open flag arrives in a later render. Enabling hover alone never presents.
            .onChange(of: anchorPress) { previous, current in
                guard let previous, let current, previous.target == current.target else {
                    activation.reset()
                    return
                }
                activation.tap()
            }
            .onChange(of: node.string("trigger")) { _, _ in activation.reset() }
            .onChange(of: node.flag("open")) { _, open in if !open { activation.reset() } }
    }

    @ViewBuilder private var interactiveAnchor: some View {
        if barItem, let target = pressTarget {
            // In the bar the anchor is the item's own button (Slack's channel pill): the whole glass
            // capsule takes the tap and gives the system's press, and the card grows out of the
            // capsule. The row underneath only draws; its tap and hold gestures, inside a capsule
            // larger than the row, missed taps near the capsule's edge and raced each other.
            Button {
                tree.fire(target.id, "press")
            } label: {
                SlotView(tree: tree, node: node, name: "anchor").allowsHitTesting(false)
            }
            .disabled(target.flag("disabled") || target.flag("loading"))
            .accessibilityElement(children: .combine)
        } else if node.string("trigger") == "hover", pressTarget == nil {
            Button { activation.tap() } label: { SlotView(tree: tree, node: node, name: "anchor") }
                .buttonStyle(.plain)
                .disabled(!node.flag("open"))
        } else if tree.slot("anchor", of: node) != nil {
            SlotView(tree: tree, node: node, name: "anchor")
        } else {
            Color.clear.frame(width: 1, height: 1)
        }
    }
}

extension HzPopover {
    /// The anchor slot's control that opens the popover: its first child, when it handles `press`.
    fileprivate var pressTarget: Node? {
        guard let slot = tree.slot("anchor", of: node),
              let first = slot.children.first.flatMap({ tree.node($0) }),
              tree.handles(first.id, "press")
        else { return nil }
        return first
    }
}

private struct PopoverBody: View {
    let tree: Tree
    let node: Node
    let style: TesseraTheme.Style

    var body: some View {
        VStack(alignment: .leading, spacing: style.rowGap ?? 0) { ChildrenView(tree: tree, node: node) }
    }
}
