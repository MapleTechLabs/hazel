import SwiftUI
import UniformTypeIdentifiers

// Owned by lane S2. `hz:composer` (phase 2 leaf): the `above` slot, a growing multi-line `TextField`
// with the revision pair, then the `actions` slot and a send button. The software keyboard's Return is
// a new line (send with the button); on a hardware keyboard Return sends and Shift+Return breaks.
struct HzComposer: View {
    let tree: Tree
    let node: Node
    @State private var input = RevisionedText()
    @State private var trigger: ComposerTrigger?
    @FocusState private var focused: Bool
    @State private var hovering = false
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.colorScheme) private var scheme
    @Environment(\.hzFloatingComposer) private var floating

    var body: some View {
        let sizeClass = HazelTheme.SizeClass(horizontalSizeClass)
        let disabled = node.flag("disabled"), canSend = node.flag("canSend")
        var states: Set<HazelTheme.State> = disabled ? [.disabled] : []
        if hovering { states.insert(.hover) }
        let s = HazelTheme.Recipes.composer.styles(
            ["input", "send", "sendIcon", "above", "actions"], flags: canSend ? ["canSend"] : [], states: states,
            sizeClass: sizeClass)
        let root = s[""]!, field = s["input"]!, send = s["send"]!, sendIcon = s["sendIcon"]!
        let placeholder = node.string("placeholder") ?? ""

        // Three rows always, as the web's grid keeps its row gaps when a slot is empty.
        return VStack(alignment: .leading, spacing: root.gap ?? 0) {
            HStack(spacing: s["above"]!.gap ?? 0) { SlotView(tree: tree, node: node, name: "above") }
            TextField(text: input.binding, selection: $input.selection,
                      prompt: Text(placeholder).foregroundStyle(HazelTheme.Colors.mutedFg.color), axis: .vertical) {
                Text(placeholder.isEmpty ? "Message" : placeholder)
            }
            .font(field.controlFont(sizeClass))
            .lineSpacing(field.lineSpacing(sizeClass))
            .foregroundStyle(field.color?.color ?? .primary)
            .lineLimit(1 ... 8)
            .frame(minHeight: field.lineHeight(sizeClass))
            .focused($focused)
            .disabled(disabled)
            .onKeyPress(keys: [.upArrow, .downArrow, .return, .tab, .escape], phases: .down) { press in
                handleKey(press, canSend: canSend && !disabled)
            }
            .hzBox(field)
            HStack(spacing: s["actions"]!.gap ?? 0) {
                SlotView(tree: tree, node: node, name: "actions")
                Spacer(minLength: 0)
                Button {
                    if canSend, !disabled { input.submit() }
                } label: {
                    // The round send button: muted while empty, primary once it can send.
                    ControlIcon(name: "arrow-up", size: sendIcon.size ?? 14,
                                color: (sendIcon.color ?? send.color)?.color ?? .secondary)
                        .hzSize(send)
                        .hzControlBox(send, scheme)
                        .hzHitTarget()
                }
                .buttonStyle(.plain)
                .disabled(disabled || !canSend)
                .accessibilityLabel("Send")
            }
            // Where the row, and so its first action (Attach), is on screen: Attach's sheet points there.
            .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { ComposerDrops.actions = $0 }
        }
        .hzComposerSurface(root, scheme, glass: floating)
        // The whole card is the field, as Messages' input is: a tap anywhere but on a button (the
        // padding, the gap above the actions, beside a short line) puts the caret in it. The text view
        // itself is one line tall, a small target in a card several times that.
        .contentShape(.rect)
        .simultaneousGesture(TapGesture().onEnded { if !disabled, !focused { focused = true } })
        .onHover { hovering = $0 }
        .onDrop(of: [.fileURL, .image, .data], isTargeted: nil) { providers in
            guard tree.handles(node.id, "files"), !providers.isEmpty else { return false }
            ComposerDrops.dropped = providers
            tree.fire(node.id, "files", ["count": .number(Double(providers.count))])
            return true
        }
        .onChange(of: input.text) { syncTrigger() }
        .onChange(of: input.selection) { syncTrigger() }
        .hzTextControl(tree, node, input, focused: $focused)
    }

    private func handleKey(_ press: KeyPress, canSend: Bool) -> KeyPress.Result {
        let key: String? = switch press.key {
        case .upArrow: "up"
        case .downArrow: "down"
        case .return: "enter"
        case .tab: "tab"
        case .escape: "escape"
        default: nil
        }
        if trigger != nil, let key, !press.modifiers.contains(.shift), tree.handles(node.id, "key") {
            tree.fire(node.id, "key", ["key": .string(key)])
            if key == "escape" { trigger = nil }
            return .handled
        }
        guard press.key == .return, !press.modifiers.contains(.shift) else { return .ignored }
        if canSend { input.submit() }
        return .handled
    }

    /// Raises `trigger` when the caret enters or leaves `@ # / :` at a word start (`query` null on close).
    private func syncTrigger() {
        let next = input.caret.flatMap { ComposerTrigger.at(input.text, caret: $0) }
        guard next != trigger else { return }
        let closed = trigger
        trigger = next
        guard tree.handles(node.id, "trigger") else { return }
        if let next {
            tree.fire(node.id, "trigger", ["kind": .string(next.kind), "query": .string(next.query)])
        } else if let closed {
            tree.fire(node.id, "trigger", ["kind": .string(closed.kind), "query": .null])
        }
    }
}

/// The trigger the caret is in (the web's `triggerAt`): a trigger character at a word start, then no
/// whitespace; a command (`/`) only as the message's first word.
struct ComposerTrigger: Equatable {
    let kind: String
    let query: String

    static func at(_ text: String, caret: Int) -> ComposerTrigger? {
        let before = String(text.utf16.prefix(caret)) ?? text
        let marks: Set<Character> = ["@", "#", "/", ":"]
        var query = ""
        for (index, char) in zip(before.indices, before).reversed() {
            if marks.contains(char) {
                let start = index == before.startIndex || before[before.index(before: index)].isWhitespace
                guard start else { return nil }
                if char == "/", before.drop(while: \.isWhitespace).first != "/" { return nil }
                return ComposerTrigger(kind: String(char), query: query)
            }
            if char.isWhitespace { return nil }
            query.insert(char, at: query.startIndex)
        }
        return nil
    }
}

/// The items of the last `files` event, for the iOS `Files.dropped` (lane F); taking clears them.
@MainActor
enum ComposerDrops {
    static var dropped: [NSItemProvider] = []
    /// The last drawn composer's actions row, in screen coordinates (`NativeFiles`' Attach sheet).
    static var actions: CGRect?
    static func take() -> [NSItemProvider] {
        defer { dropped = [] }
        return dropped
    }
}

private extension View {
    /// The card: the recipe's box, or, floating over its chat, Liquid Glass in the card's shape (the
    /// rows show through as they scroll under it, as the system's own inputs float).
    @ViewBuilder func hzComposerSurface(_ style: HazelTheme.Style, _ scheme: ColorScheme, glass: Bool) -> some View {
        if glass {
            hzControlBox(style.glassBare, scheme)
                .glassEffect(.regular.interactive(), in: .rect(cornerRadius: style.radius ?? 0, style: .continuous))
                .opacity(style.opacity ?? 1)
        } else {
            hzControlBox(style, scheme)
        }
    }
}

private extension HazelTheme.Style {
    /// The box's layout without its fill, border, shadow or opacity: what glass draws instead.
    var glassBare: Self {
        var bare = self
        bare.background = nil
        bare.shadow = nil
        bare.borderColor = nil
        bare.opacity = nil
        return bare
    }
}
