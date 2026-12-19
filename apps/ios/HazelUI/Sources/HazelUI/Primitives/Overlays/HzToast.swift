import SwiftUI
import UIKit

// `ts:toast` on iOS (lane S3): a transient notice in its own pass-through window above the app's
// sheets. On a phone it sits under the status bar (the bottom holds the tab bar, the composer and a
// sheet's buttons) and open toasts stack downwards; on a wide screen at the bottom end corner, stacking
// upwards. The newest is at the edge. VoiceOver announces it. Its close button raises `dismiss` (the
// view's timer closes it too). In place it draws the panel. It rises in and drops out (`toastIn`,
// `toastOut`; from and to the top on a phone); a closing toast, and its node, stay until the exit ends.
struct HzToast: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let open = node[prop: "open"]?.bool == true
        if node.overlayInPlace {
            MotionPresence(tag: "toast", part: "panel", shown: open, sizeClass: TesseraTheme.SizeClass(horizontal)) {
                ToastPanel(tree: tree, node: node)
                    .frame(width: horizontal == .regular ? ToastStack.regularWidth : nil)
            }
        } else {
            Color.clear.frame(width: 0, height: 0)
                .onChange(of: open, initial: true) { _, open in
                    if open { ToastWindow.shared.show(tree, node) } else { ToastWindow.shared.hide(tree, node.id) }
                }
                .onDisappear { ToastWindow.shared.hide(tree, node.id) }
        }
    }
}

/// The toast's panel: title and description, the `action` slot, and the dismiss button.
struct ToastPanel: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let recipe = TesseraTheme.Recipes.toast
        let options = node[prop: "tone"]?.string.map { ["tone": $0] } ?? [:]
        let panel = recipe.style(part: "panel", sizeClass: sizeClass)
        let body = recipe.style(part: "body", sizeClass: sizeClass)
        let content = recipe.style(part: "content", sizeClass: sizeClass)
        // The action and the close button stay centred on the panel (the web's `align-items`).
        HStack(alignment: .center, spacing: panel.gap ?? 0) {
            VStack(alignment: .leading, spacing: body.rowGap ?? 0) {
                if let title = node.overlayText("title") {
                    Text(title).hzText(recipe.style(part: "title", options: options, sizeClass: sizeClass), sizeClass)
                }
                if let description = node.overlayText("description") {
                    Text(description).hzText(recipe.style(part: "description", sizeClass: sizeClass), sizeClass)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if tree.slot("action", of: node) != nil {
                HStack(spacing: content.gap ?? 0) { SlotView(tree: tree, node: node, name: "action") }
            }
            OverlayCloseButton(style: recipe.style(part: "close", sizeClass: sizeClass), label: "Dismiss") {
                tree.fire(node.id, "dismiss")
            }
        }
        .hzOverlayPanel(panel)
        .accessibilityElement(children: .contain)
    }
}

/// The one window toasts float in: above the app's own (and its sheets), passing every touch
/// outside a toast through to the app.
@MainActor
final class ToastWindow {
    static let shared = ToastWindow()

    struct Entry: Identifiable {
        let tree: Tree
        let node: Node
        /// Closing: its exit plays, then it goes (`finish`).
        var exiting = false
        /// Which open this is, so a reopen's entry is not finished by an older exit.
        var generation = 0
        var id: NodeId { node.id }
    }

    @Observable @MainActor final class Model {
        var toasts: [Entry] = []
        /// Where the stack is, in the window: only these points take touches.
        @ObservationIgnored var frame: CGRect = .zero
    }

    let model = Model()
    private var window: PassThroughWindow?
    private var generation = 0

    func show(_ tree: Tree, _ node: Node) {
        generation += 1
        if let i = index(tree, node.id) {
            // Reopened while exiting: it stays, and its enter plays again.
            guard model.toasts[i].exiting else { return }
            model.toasts[i].exiting = false
            model.toasts[i].generation = generation
            return
        }
        tree.hold(node.id)
        model.toasts.append(Entry(tree: tree, node: node, generation: generation))
        attach()
        if let title = node.overlayText("title") {
            UIAccessibility.post(notification: .announcement, argument: title)
        }
    }

    /// Plays the toast's exit, then removes it; at once when no exit plays (Reduce Motion, tests).
    func hide(_ tree: Tree, _ id: NodeId) {
        guard let i = index(tree, id), !model.toasts[i].exiting else { return }
        let exit = HazelMotion.spec("toast", .exit, part: "panel")
        guard HazelMotion.enabled, !HazelMotion.reduced(), let exit, let timeline = MotionTimeline(exit, reduceMotion: false)
        else { return finish(tree, id, generation: model.toasts[i].generation) }
        model.toasts[i].exiting = true
        let entry = model.toasts[i].generation
        Task {
            try? await Task.sleep(for: .seconds(timeline.delay + timeline.duration))
            self.finish(tree, id, generation: entry)
        }
    }

    /// Removes the toast once its exit ended, unless it was reopened since.
    func finish(_ tree: Tree, _ id: NodeId, generation: Int) {
        guard let i = index(tree, id), model.toasts[i].generation == generation else { return }
        model.toasts.remove(at: i)
        tree.release(id)
        if model.toasts.isEmpty {
            window?.isHidden = true
            window = nil
        }
    }

    private func index(_ tree: Tree, _ id: NodeId) -> Int? {
        model.toasts.firstIndex { $0.node.id == id && $0.tree === tree }
    }

    var isShowing: Bool { window != nil && !model.toasts.isEmpty }

    private func attach() {
        guard window == nil else { return }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
        // No scene (a package test runner): a window of the screen's size.
        let window = scene.map { PassThroughWindow(windowScene: $0) } ?? PassThroughWindow(frame: UIScreen.main.bounds)
        window.model = model
        window.windowLevel = .alert
        let host = UIHostingController(rootView: ToastStack(model: model))
        host.view.backgroundColor = .clear
        window.rootViewController = host
        if let style = scene?.windows.first(where: \.isKeyWindow)?.traitCollection.userInterfaceStyle {
            window.overrideUserInterfaceStyle = style
        }
        window.isHidden = false
        self.window = window
    }
}

private final class PassThroughWindow: UIWindow {
    weak var model: ToastWindow.Model?

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        model?.frame.contains(point) ?? false
    }
}

/// Open toasts from their edge inwards, newest first: down from the top on a phone, up from the
/// bottom at the toast's width in the regular size class. Each plays the recipe's enter when it
/// appears and its exit while closing, mirrored where the edge is the top.
private struct ToastStack: View {
    let model: ToastWindow.Model
    @Environment(\.horizontalSizeClass) private var horizontal

    /// The web's renderer-owned 22rem (`focus/surface.ts`) for a wide screen.
    static let regularWidth: CGFloat = 352

    var body: some View {
        let inset = TesseraTheme.space["4"] ?? 0
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        // The web's compact rule (`focus/surface.ts`): 8pt under the safe area, 16pt from the sides.
        let top = sizeClass == .compact
        VStack(spacing: TesseraTheme.space["2"] ?? 0) {
            ForEach(top ? model.toasts.reversed() : model.toasts) { toast in
                let trigger: TesseraTheme.Motion.Trigger = toast.exiting ? .exit : .enter
                let recipe = HazelMotion.spec("toast", trigger, part: "panel", sizeClass: sizeClass)
                let spec = top ? recipe?.flippedVertically : recipe
                ToastPanel(tree: toast.tree, node: toast.node)
                    .modifier(MotionModifier(cue: spec.map { MotionCue(spec: $0, id: toast.generation * 2 + (toast.exiting ? 1 : 0)) }))
                    .allowsHitTesting(!toast.exiting)
            }
        }
        .frame(maxWidth: horizontal == .regular ? Self.regularWidth : .infinity)
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { model.frame = $0 }
        .padding(.horizontal, inset)
        .padding(top ? .top : .bottom, top ? TesseraTheme.space["2"] ?? 0 : inset)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: top ? .top : .bottomTrailing)
    }
}
