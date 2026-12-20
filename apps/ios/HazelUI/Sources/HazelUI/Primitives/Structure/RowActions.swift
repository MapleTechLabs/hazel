import SwiftUI
import UIKit

// `p5-row-actions` on touch (lane S4): an `ts:item`'s `rowActions` (`Content.RowAction`), each raising
// `action {id}`. Actions with an `edge` sit under a swipe from that edge (the first on an edge, the
// outermost, runs on a full swipe, with the selection haptic as the row crosses the threshold);
// every action is in the long-press menu and in VoiceOver's actions; a `primary` action with no edge
// is also a button at the row's end at rest (its icon, else its label). `shortcut` is a pointer host's: ignored.
// The rows are SwiftUI views in a scroll view, not a `List`, so the swipe is the row's own pan, which
// begins only for a mostly horizontal drag and leaves vertical scrolling to the scroll view.

/// One `Content.RowAction` as the item's prop carries it.
struct RowAction: Identifiable, Equatable {
    enum Edge { case leading, trailing }

    let id: String
    let label: String
    let icon: String?
    let primary: Bool
    let edge: Edge?
    let destructive: Bool
    let disabled: Bool

    /// The item's `rowActions`, in order; entries without an id or a label are skipped.
    @MainActor static func of(_ node: Node) -> [RowAction] {
        (node[prop: "rowActions"]?.array ?? []).compactMap { value in
            guard let object = value.object, let id = object["id"]?.string, let label = object["label"]?.string
            else { return nil }
            let edge: Edge? = switch object["edge"]?.string {
            case "leading": .leading
            case "trailing": .trailing
            default: nil
            }
            return RowAction(
                id: id, label: label, icon: object["icon"]?.string, primary: object["primary"]?.bool == true,
                edge: edge, destructive: object["destructive"]?.bool == true,
                disabled: object["disabled"]?.bool == true)
        }
    }
}

extension View {
    /// The row's actions: its swipes, its long-press menu and its VoiceOver actions. Nothing when it has none.
    func hzRowActions(_ actions: [RowAction], run: @escaping (RowAction) -> Void) -> some View {
        modifier(RowActionsModifier(actions: actions, run: run))
    }
}

private struct RowActionsModifier: ViewModifier {
    let actions: [RowAction]
    let run: (RowAction) -> Void

    func body(content: Content) -> some View {
        if actions.isEmpty {
            content
        } else {
            let enabled = actions.filter { !$0.disabled }
            content
                .modifier(RowSwipe(
                    leading: enabled.filter { $0.edge == .leading },
                    trailing: enabled.filter { $0.edge == .trailing }, run: run))
                .contextMenu {
                    ForEach(actions) { action in
                        Button(role: action.destructive ? .destructive : nil) { run(action) } label: {
                            if let icon = action.icon {
                                Label { Text(action.label) } icon: { StructureIcon.image(icon) }
                            } else {
                                Text(action.label)
                            }
                        }
                        .disabled(action.disabled)
                    }
                }
                .accessibilityActions {
                    ForEach(enabled) { action in
                        Button(action.label) { run(action) }
                    }
                }
        }
    }
}

/// The swipe: the row slides over a tray of its edge's actions; released past half the tray it stays
/// open (a tap on the row closes it), past 60% of the row's width the outermost action runs.
private struct RowSwipe: ViewModifier {
    let leading: [RowAction]
    let trailing: [RowAction]
    let run: (RowAction) -> Void

    /// The row's travel now, and where it rests (0, or open at a tray's width).
    @State private var offset: CGFloat = 0
    @State private var rest: CGFloat = 0
    @State private var width: CGFloat = 0
    /// Past the full swipe threshold: the outermost action fills the tray and runs on release.
    @State private var armed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Each tray button's width, as a system swipe action's.
    private static let buttonWidth: CGFloat = 74
    private static let fullSwipe: CGFloat = 0.6

    func body(content: Content) -> some View {
        Group { swiped(content) }
            // An open tray whose edge has no enabled action left closes, rather than leaving a blank.
            // Each edge's ids as their own list: no separator an id could forge.
            .onChange(of: [leading.map(\.id), trailing.map(\.id)]) {
                if (rest > 0 && leading.isEmpty) || (rest < 0 && trailing.isEmpty) { settle(0) }
                // A full swipe runs only the action it armed: new actions under it disarm it, and the
                // drag must move again to arm the new first one.
                armed = false
            }
    }

    @ViewBuilder private func swiped(_ content: Content) -> some View {
        if leading.isEmpty, trailing.isEmpty {
            content
        } else {
            content
                .overlay {
                    // Open, a tap on the row closes it rather than pressing it.
                    if rest != 0 { Color.clear.contentShape(Rectangle()).onTapGesture { settle(0) } }
                }
                .offset(x: offset)
                .overlay(alignment: .leading) {
                    if offset > 0 { tray(leading, width: offset, edge: .leading) }
                }
                .overlay(alignment: .trailing) {
                    if offset < 0 { tray(trailing, width: -offset, edge: .trailing) }
                }
                .clipped()
                .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
                .gesture(SwipePan(
                    allows: { dx in rest != 0 || (dx > 0 ? !leading.isEmpty : !trailing.isEmpty) },
                    changed: changed, ended: ended, cancelled: { settle(rest) }))
        }
    }

    private func trayWidth(_ actions: [RowAction]) -> CGFloat { CGFloat(actions.count) * Self.buttonWidth }

    private func changed(_ dx: CGFloat) {
        var next = rest + dx
        let actions = next > 0 ? leading : trailing
        if actions.isEmpty { next = 0 }
        let tray = trayWidth(actions)
        // Beyond the tray the row moves on only toward a full swipe; it never passes the row's width.
        if abs(next) > tray, width > 0 {
            next = next.sign == .minus ? max(next, -width) : min(next, width)
        }
        offset = next
        // Only a drag outward arms: one closing an open tray (from its full width back toward 0) never does.
        let outward = abs(next) > abs(rest) && (rest == 0 || (next > 0) == (rest > 0))
        let nowArmed = width > 0 && outward && abs(next) > width * Self.fullSwipe && !actions.isEmpty
        if nowArmed != armed {
            armed = nowArmed
            if nowArmed { UISelectionFeedbackGenerator().selectionChanged() }
        }
    }

    private func ended(_ dx: CGFloat, _ velocity: CGFloat) {
        let at = rest + dx
        let actions = at > 0 ? leading : trailing
        if armed, let first = actions.first {
            armed = false
            settle(0)
            run(first)
            return
        }
        let tray = trayWidth(actions)
        // A fling toward the edge's tray opens it; one back closes it.
        let fling = abs(velocity) > 600 && (velocity > 0) == (at > 0)
        let open = !actions.isEmpty && (abs(at) > tray / 2 || fling) && !(abs(velocity) > 600 && !fling)
        settle(open ? (at > 0 ? tray : -tray) : 0)
    }

    private func settle(_ to: CGFloat) {
        armed = false
        rest = to
        withAnimation(controlAnimation(TesseraTheme.durationSeconds("normal"), reduceMotion: reduceMotion)) { offset = to }
    }

    /// An edge's buttons in the room the row has left, the outermost at the edge; armed, it alone.
    private func tray(_ actions: [RowAction], width: CGFloat, edge: RowAction.Edge) -> some View {
        let shown = armed ? Array(actions.prefix(1)) : actions
        let ordered = edge == .trailing ? Array(shown.reversed()) : shown
        return HStack(spacing: 0) {
            ForEach(ordered) { action in
                Button {
                    settle(0)
                    run(action)
                } label: {
                    TrayFace(action: action, outermost: action.id == actions.first?.id)
                }
                .buttonStyle(.plain)
            }
        }
        .frame(width: width)
        .animation(controlAnimation(TesseraTheme.durationSeconds("fast"), reduceMotion: reduceMotion), value: armed)
    }
}

/// A tray button: its icon over its label in white, on danger for a destructive action, the brand for
/// the outermost one, else the strong neutral.
private struct TrayFace: View {
    let action: RowAction
    let outermost: Bool

    var body: some View {
        let fill = action.destructive ? TesseraTheme.resolvedColor(TesseraTheme.Colors.danger) : outermost ? TesseraTheme.resolvedColor(TesseraTheme.Colors.primary) : TesseraTheme.resolvedColor(TesseraTheme.Colors.fg_3)
        let ink = action.destructive ? TesseraTheme.resolvedColor(TesseraTheme.Colors.danger_fg) : outermost ? TesseraTheme.resolvedColor(TesseraTheme.Colors.primary_fg) : TesseraTheme.resolvedColor(TesseraTheme.Colors.bg)
        VStack(spacing: TesseraTheme.space("1")) {
            if let icon = action.icon {
                StructureIcon.image(icon).resizable().scaledToFit()
                    .frame(width: TesseraTheme.space("5"), height: TesseraTheme.space("5"))
            }
            Text(action.label).font(Inter.font(size: 12, weight: TesseraTheme.Font.weightStrong)).lineLimit(1)
        }
        .foregroundStyle(ink.color)
        .padding(.horizontal, TesseraTheme.space("1"))
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(fill.color)
        .contentShape(Rectangle())
    }
}

/// The row's horizontal pan: a UIKit recognizer that begins only for a mostly horizontal drag toward an
/// edge with actions (or any drag while the row is open), so the scroll view keeps vertical drags.
private struct SwipePan: UIGestureRecognizerRepresentable {
    let allows: (CGFloat) -> Bool
    let changed: (CGFloat) -> Void
    let ended: (_ dx: CGFloat, _ velocity: CGFloat) -> Void
    /// The system took the touch: the row goes back to where it rested and runs nothing.
    let cancelled: () -> Void

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var allows: (CGFloat) -> Bool = { _ in false }

        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer else { return false }
            // Decided on the travel so far, not the latest sample alone: a slow start, a press then
            // a drag, or a little vertical drift at first still swipes when the drag is mostly
            // sideways; the instantaneous speed only breaks a tie while the finger has barely moved.
            let travel = pan.translation(in: pan.view)
            let velocity = pan.velocity(in: pan.view)
            let moved = max(abs(travel.x), abs(travel.y)) >= 4
            let dx = moved ? travel.x : velocity.x
            let dy = moved ? travel.y : velocity.y
            return abs(dx) > abs(dy) && allows(dx)
        }
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        pan.maximumNumberOfTouches = 1
        context.coordinator.allows = allows
        return pan
    }

    func updateUIGestureRecognizer(_ recognizer: UIPanGestureRecognizer, context: Context) {
        context.coordinator.allows = allows
    }

    func handleUIGestureRecognizerAction(_ recognizer: UIPanGestureRecognizer, context: Context) {
        let dx = recognizer.translation(in: recognizer.view).x
        switch recognizer.state {
        case .changed: changed(dx)
        case .ended: ended(dx, recognizer.velocity(in: recognizer.view).x)
        case .cancelled, .failed: cancelled()
        default: break
        }
    }
}
