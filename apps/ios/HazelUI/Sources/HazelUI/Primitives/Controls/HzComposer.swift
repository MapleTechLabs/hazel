import SwiftUI
import UniformTypeIdentifiers

// Owned by lane S2. `ts:composer` (phase 2 leaf): the `above` slot, a growing multi-line text view
// (`ComposerTextView`: custom emoji and mentions drawn as one piece each) with the revision pair, then
// the `actions` slot and a send button. The software keyboard's Return is
// a new line (send with the button); on a hardware keyboard Return sends and Shift+Return breaks.
struct HzComposer: View {
    nonisolated static let cancelContext: HostFeature = .cancelContext

    let tree: Tree
    let node: Node
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var input = RevisionedText()
    @State private var trigger: ComposerTrigger?
    @State private var focused = false
    @State private var hovering = false
    /// The `above` slot's, the action buttons' and the send button's frames on screen: taps there are
    /// those controls', not the field's (the row's empty middle still focuses it).
    // Hit testing reads the latest frames. Writing them must not schedule another layout.
    private final class Controls { var frames: [CGRect] = [.zero, .zero, .zero] }
    @State private var controls = Controls()
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.colorScheme) private var scheme
    @Environment(\.hzFloatingComposer) private var floating

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
        let disabled = node.flag("disabled"), canSend = node.flag("canSend") &&
            (node[prop: "context"] == nil || (node[prop: "context"]?.object != nil && node.events.contains("cancelContext")))
        var states: Set<TesseraTheme.State> = disabled ? [.disabled] : []
        if hovering { states.insert(.hover) }
        if focused { states.insert(.focusWithin) }
        let s = TesseraTheme.Recipes.composer.styles(
            ["input", "send", "sendIcon", "above", "actions", "context", "contextLabel", "contextPrefix",
             "contextText", "contextAuthor", "contextTitle", "contextIcon"], flags: canSend ? ["canSend"] : [], states: states,
            sizeClass: sizeClass)
        let placeholder = node.string("placeholder") ?? ""
        let mention = TesseraTheme.Recipes.richText.style(part: "mention", sizeClass: sizeClass)

        // The open trigger's suggestions, a card of their own just above the composer's (in its
        // layout, so they take taps and the list keeps its rows clear of them).
        return VStack(spacing: TesseraTheme.space["2"] ?? 8) {
            ComposerSuggestions(tree: tree, node: node, sizeClass: sizeClass)
            VStack(spacing: 0) {
                contextBar(s, sizeClass)
                card(s: s, sizeClass: sizeClass, disabled: disabled, canSend: canSend, placeholder: placeholder, mention: mention)
            }
        }
        .animation(controlAnimation(s[""]!, reduceMotion: reduced), value: node[prop: "suggestions"]?.array?.isEmpty == false || node.string("emptyText") != nil)
        .onChange(of: input.text) { syncTrigger() }
        .onChange(of: input.selection) { syncTrigger() }
        .hzTextControl(tree, node, input, focus: $focused)
    }

    @ViewBuilder private func contextBar(_ s: [String: TesseraTheme.Style], _ sizeClass: TesseraTheme.SizeClass) -> some View {
        if let context = node[prop: "context"]?.object {
            let edit = context["kind"]?.string == "edit"
            let bar = s["context"]!, label = s["contextLabel"]!
            HStack(spacing: bar.gap ?? 0) {
                HStack(spacing: label.gap ?? 0) {
                    if edit {
                        Image(systemName: "pencil").foregroundStyle(s["contextIcon"]!.color?.color ?? .secondary)
                            .accessibilityHidden(true)
                        Text("Editing message").hzText(label.merged(s["contextTitle"]!), sizeClass)
                    } else {
                        Text("Replying to").hzText(label.merged(s["contextPrefix"]!), sizeClass).layoutPriority(2)
                        Text(context["author"]?.string ?? "message")
                            .hzText(label.merged(s["contextAuthor"]!), sizeClass).layoutPriority(1)
                        if let text = context["text"]?.string {
                            Text(text).hzText(label.merged(s["contextText"]!), sizeClass)
                        }
                    }
                }
                .lineLimit(1)
                .accessibilityElement(children: .combine)
                .frame(maxWidth: .infinity, alignment: .leading)
                FieldAction(label: edit ? "Cancel edit" : "Cancel reply", symbol: "xmark") {
                    guard tree.node(node.id) === node, node[prop: "context"]?.object == context else { return }
                    tree.fire(node.id, "cancelContext")
                }
                .frame(width: 44, height: 44)
                .disabled(node.flag("disabled"))
            }
            .padding(.horizontal, bar.paddingX ?? 0)
            .background(bar.background?.color ?? .clear)
            .overlay(alignment: .bottom) {
                if let divider = bar.divider { Rectangle().fill(divider.color).frame(height: 1) }
            }
            .clipShape(UnevenRoundedRectangle(topLeadingRadius: s[""]!.radius ?? 0, topTrailingRadius: s[""]!.radius ?? 0))
        }
    }

    private func card(
        s: [String: TesseraTheme.Style], sizeClass: TesseraTheme.SizeClass, disabled: Bool, canSend: Bool,
        placeholder: String, mention: TesseraTheme.Style
    ) -> some View {
        let root = s[""]!, field = s["input"]!, send = s["send"]!, sendIcon = s["sendIcon"]!
        // Three rows always, as the web's grid keeps its row gaps when a slot is empty.
        return VStack(alignment: .leading, spacing: root.gap ?? 0) {
            HStack(spacing: s["above"]!.gap ?? 0) { SlotView(tree: tree, node: node, name: "above") }
                .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { controls.frames[0] = $0 }
            ComposerTextView(
                input: input, focused: $focused,
                style: ComposerMarkup.Style(
                    font: field.uiFont(sizeClass), color: field.color?.uiColor ?? .label,
                    lineSpacing: field.lineSpacing(sizeClass),
                    mentionColor: mention.color?.uiColor ?? .tintColor,
                    mentionBackground: mention.background?.uiColor ?? .clear),
                names: mentionNames, lineHeight: field.lineHeight(sizeClass), maxLines: 8,
                disabled: disabled, suggesting: trigger != nil
            ) { key in handleKey(key, canSend: canSend && !disabled) }
            .frame(minHeight: field.lineHeight(sizeClass))
            .overlay(alignment: .topLeading) {
                if input.text.isEmpty {
                    Text(placeholder.isEmpty ? "Message" : placeholder)
                        .font(field.controlFont(sizeClass))
                        .foregroundStyle(TesseraTheme.Colors.mutedFg.color)
                        .frame(minHeight: field.lineHeight(sizeClass))
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .accessibilityLabel(placeholder.isEmpty ? "Message" : placeholder)
            .hzBox(field)
            HStack(spacing: s["actions"]!.gap ?? 0) {
                // One stack around the slot, so its buttons measure as one frame.
                HStack(spacing: s["actions"]!.gap ?? 0) { SlotView(tree: tree, node: node, name: "actions") }
                    .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { controls.frames[1] = $0 }
                Spacer(minLength: 0)
                Button {
                    if canSend, !disabled, tree.node(node.id) === node, !tree.isRetired(node.id) { input.submit() }
                } label: {
                    // The round send button: muted while empty, primary once it can send.
                    ControlIcon(name: "arrow-up", size: sendIcon.size ?? 14,
                                color: (sendIcon.color ?? send.color)?.color ?? .secondary)
                        .hzSize(send)
                        .hzControlBox(send, scheme)
                        .hzHitTarget()
                }
                .buttonStyle(ComposerSendStyle(sizeClass: sizeClass))
                .disabled(disabled || !canSend)
                .accessibilityLabel(node[prop: "context"]?.object?["kind"]?.string == "edit" ? "Save edit" : node[prop: "context"] != nil ? "Send reply" : "Send")
                .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { controls.frames[2] = $0 }
            }
            // Where the row, and so its first action (Attach), is on screen: Attach's sheet points there.
            .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { ComposerDrops.actions = $0 }
        }
        .hzComposerSurface(root, scheme, glass: floating)
        // The whole card is the field, as Messages' input is: a tap on the padding, the gap or beside a
        // short line puts the caret in it (the text view itself is one line tall, a small target in a
        // card several times that). Taps in the `above` slot and the actions row stay their controls'.
        .contentShape(.rect)
        .simultaneousGesture(SpatialTapGesture(coordinateSpace: .global).onEnded { tap in
            guard !disabled, !focused, !controls.frames.contains(where: { $0.contains(tap.location) }) else { return }
            focused = true
        })
        .onHover { hovering = $0 }
        .onDrop(of: [.fileURL, .image, .data], isTargeted: nil) { providers in
            !disabled && NativeFiles.stage(providers, tree: tree, node: node)
        }
    }

    /// A hardware key (`ComposerUITextView`): while suggestions are open the arrows, Return, Tab and
    /// Escape are theirs; otherwise Return sends (Shift+Return, never asked for, breaks the line).
    func handleKey(_ key: String, canSend: Bool) -> Bool {
        if trigger != nil, tree.handles(node.id, "key") {
            tree.fire(node.id, "key", ["key": .string(key)])
            if key == "escape" { trigger = nil }
            return true
        }
        if key == "escape" {
            if node[prop: "context"]?.object != nil, tree.handles(node.id, "cancelContext") {
                return tree.fire(node.id, "cancelContext")
            }
            return tree.fire(node.id, "escape")
        }
        if key == "up", input.text.isEmpty { return tree.fire(node.id, "editLast") }
        guard key == "enter" else { return false }
        if canSend { input.submit() }
        return true
    }

    /// The members, groups and bots a mention token names (`mentions`), by id.
    private var mentionNames: [String: String] {
        var names: [String: String] = [:]
        for each in node[prop: "mentions"]?.array ?? [] {
            if let id = each.object?["id"]?.string, let name = each.object?["name"]?.string { names[id] = name }
        }
        return names
    }

    /// Raises `trigger` when the caret enters or leaves `@ # / :` at a word start (`query` null on close).
    private func syncTrigger() {
        // Tokens read as one character, so a mention's `@` or an emoji's `:` opens nothing.
        let next = input.caret.flatMap { caret in
            let (text, moved) = ComposerMarkup.collapsed(input.text, caret: caret)
            return ComposerTrigger.at(text, caret: moved)
        }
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

/// The native control owns press cancellation. The recipe owns the enabled pressed pose.
struct ComposerSendStyle: ButtonStyle {
    let sizeClass: TesseraTheme.SizeClass
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduced

    static func scale(pressed: Bool, enabled: Bool, reduced: Bool, sizeClass: TesseraTheme.SizeClass) -> CGFloat {
        guard enabled, !reduced else { return 1 }
        return TesseraTheme.Recipes.composer.style(part: "send", flags: ["canSend"],
            partStates: ["send": pressed ? [.pressed] : []], sizeClass: sizeClass).scale ?? 1
    }

    static func releaseAnimation(pressed: Bool, enabled: Bool, reduced: Bool, sizeClass: TesseraTheme.SizeClass) -> Animation? {
        guard enabled, !pressed else { return nil }
        let style = TesseraTheme.Recipes.composer.style(part: "send", flags: ["canSend"], sizeClass: sizeClass)
        return controlAnimation(style, reduceMotion: reduced)
    }

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(Self.scale(pressed: configuration.isPressed, enabled: enabled, reduced: reduced, sizeClass: sizeClass))
            .animation(Self.releaseAnimation(pressed: configuration.isPressed, enabled: enabled,
                                             reduced: reduced, sizeClass: sizeClass), value: configuration.isPressed)
    }
}

@MainActor
enum ComposerDrops {
    static var actions: CGRect?
}

private extension View {
    /// The card: the recipe's box, or, floating over its chat, Liquid Glass in the card's shape (the
    /// rows show through as they scroll under it, as the system's own inputs float).
    @ViewBuilder func hzComposerSurface(_ style: TesseraTheme.Style, _ scheme: ColorScheme, glass: Bool) -> some View {
        if glass {
            hzControlBox(style.glassBare, scheme)
                .glassEffect(.regular.interactive(), in: .rect(cornerRadius: style.radius ?? 0, style: .continuous))
                .opacity(style.opacity ?? 1)
        } else {
            hzControlBox(style, scheme)
        }
    }
}

private extension TesseraTheme.Style {
    /// The box's layout without its fill, border, shadow or opacity: what glass draws instead.
    var glassBare: Self {
        var bare = self
        bare.apply(.material(nil))
        bare.apply(.background(nil))
        bare.shadow = nil
        bare.borderColor = nil
        bare.opacity = nil
        return bare
    }
}
