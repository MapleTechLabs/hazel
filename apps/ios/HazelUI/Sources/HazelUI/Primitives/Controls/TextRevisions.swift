import Observation
import SwiftUI

// Owned by lane S2. The controlled text rule (G5), line for line `packages/ui/src/native/revisions.ts`:
// `rev` counts this field's edits, `edit` the Model's; the field owns the text while editing.

struct TextRevisions: Equatable {
    struct Incoming: Equatable { let text: String, rev: Int, edit: Int }
    struct Change: Equatable { let value: String, rev: Int, edit: Int }

    private(set) var text = ""
    private(set) var rev = 0
    private(set) var edit = 0
    /// Local revisions the Model may still answer: `history[rev]` is the text at that revision.
    private var history: [Int: String] = [0: ""]

    /// A local edit: the next revision and the change to send; a no-op edit sends nothing.
    mutating func edit(_ next: String) -> Change? {
        guard !next.utf16.elementsEqual(text.utf16) else { return nil }
        rev += 1
        text = next
        history[rev] = next
        return Change(value: next, rev: rev, edit: edit)
    }

    /// What `submit` sends: the text at the current revision.
    var current: Change { Change(value: text, rev: rev, edit: edit) }

    /// A `value` from the Model: applied, ignored as stale, or rebased (then sent as a change).
    mutating func receive(_ incoming: Incoming) -> Change? {
        let (r, m) = (incoming.rev, incoming.edit)
        if m < edit || (m == edit && r < rev) { return nil }
        if r >= rev {
            (text, rev, edit, history) = (incoming.text, r, m, [r: incoming.text])
            return nil
        }
        // A Model edit against revision `r` while the user typed on: keep what was appended since.
        history = history.filter { $0.key >= r }
        if let base = history[r], text.utf16.starts(with: base.utf16), text.prefix(base.count).utf16.count == base.utf16.count {
            text = incoming.text + text.dropFirst(base.count)
            // The Model can replace this same revision again before it sees our change. Only the suffix
            // is local: never send an earlier replacement back as something the user typed.
            history[r] = incoming.text
        }
        rev += 1
        edit = m
        history[rev] = text
        return Change(value: text, rev: rev, edit: edit)
    }

    /// A wire `value` prop: `{text, rev, edit}`, or nothing usable.
    static func decode(_ value: JSONValue?) -> Incoming? {
        guard let object = value?.object, let text = object["text"]?.string,
              let rev = object["rev"]?.number, let edit = object["edit"]?.number,
              (0...9_007_199_254_740_991).contains(rev), (0...9_007_199_254_740_991).contains(edit),
              rev.rounded() == rev, edit.rounded() == edit
        else { return nil }
        return Incoming(text: text, rev: Int(rev), edit: Int(edit))
    }
}

extension TextRevisions.Change {
    /// The `change` and `submit` payload (`TextField.ChangePayload`).
    var payload: JSONValue { ["value": .string(value), "rev": .number(Double(rev)), "edit": .number(Double(edit))] }
}

/// One text control's state, shared by textField, textArea, searchField and composer: the revision
/// pair, the selection, and where its changes go. Each edit and rebase fires `change` on the node.
@MainActor
@Observable
final class RevisionedText {
    @ObservationIgnored weak var editor: UITextView?
    private(set) var revisions = TextRevisions()
    /// A model edit accepted during composition belongs to the new draft.
    /// The editor still displays the old draft until the IME releases it.
    @ObservationIgnored var deferredReplacement = false
    /// A model replacement invalidates a field's reveal permission. Local typing,
    /// acknowledgements and refused stale values all retain the same generation.
    private(set) var replacement = 0
    var selection: TextSelection?
    @ObservationIgnored private var tree: Tree?
    @ObservationIgnored private var id: NodeId = -1

    var text: String { revisions.text }

    /// Where `change` goes; the view calls it before anything can fire.
    func attach(_ tree: Tree, _ node: Node) {
        self.tree = tree
        id = node.id
        #if DEBUG
        Self.live[node.id] = Weak(value: self)
        #endif
    }

    #if DEBUG
    /// The live control per node, for the stress test to type through the view's own binding path.
    struct Weak { weak var value: RevisionedText? }
    static var live: [NodeId: Weak] = [:]
    #endif

    /// The control's text binding: every write is a local edit.
    var binding: Binding<String> {
        Binding(get: { self.revisions.text }, set: { self.type($0) })
    }

    func type(_ next: String) {
        if let change = revisions.edit(next) { fire("change", change) }
    }

    /// A `value` prop from the Model, by the revision rule.
    func receive(_ value: JSONValue?) {
        guard let incoming = TextRevisions.decode(value) else { return }
        let before = revisions.current
        let change = revisions.receive(incoming)
        let changed = !before.value.utf16.elementsEqual(revisions.text.utf16)
        if changed { replacement += 1 }
        if editor?.markedTextRange != nil, changed || revisions.edit > before.edit {
            deferredReplacement = true
        }
        if let change { fire("change", change) }
    }

    func submit() {
        if let editor, editor.markedTextRange != nil {
            // UIKit may synchronously call the delegate while unmarking.
            let keepDraft = deferredReplacement
            editor.unmarkText()
            if !keepDraft { type(ComposerMarkup.markdown(editor.attributedText ?? NSAttributedString())) }
        }
        fire("submit", revisions.current)
    }

    /// Keep a view-local reference frame. Only the responder inside this control's
    /// region in this window can confirm focus or a native selection.
    @ObservationIgnored weak var region: UIView?
    var responder: (UIView & UITextInput)? {
        guard let region, let window = region.window else { return nil }
        let bounds = region.convert(region.bounds, to: window)
        func find(_ view: UIView) -> (UIView & UITextInput)? {
            if view.isFirstResponder, let field = view as? (UIView & UITextInput),
               bounds.intersects(view.convert(view.bounds, to: window)) { return field }
            for child in view.subviews { if let match = find(child) { return match } }
            return nil
        }
        return find(window)
    }

    /// UITextInput offsets are UTF-16. Reject a range that would split a composed character.
    func select(_ args: JSONValue) throws {
        func index(_ key: String) throws -> String.Index {
            guard let raw = args.object?[key]?.number, let offset = Int(exactly: raw),
                  offset >= 0, offset <= text.utf16.count else { throw CommandError("invalid selection") }
            let candidate = String.Index(utf16Offset: offset, in: text)
            guard candidate == text.endIndex || text.indices.contains(candidate) else {
                throw CommandError("selection splits a character")
            }
            return candidate
        }
        let start = try index("start"), end = try index("end")
        guard start <= end else { throw CommandError("inverted range") }
        guard editor?.markedTextRange == nil, responder?.markedTextRange == nil else { throw CommandError("composing") }
        selection = TextSelection(range: start ..< end)
    }

    /// The caret's UTF-16 offset, or the end when there is no single caret known.
    var caret: Int? {
        guard let selection else { return text.utf16.count }
        guard case let .selection(range) = selection.indices, range.isEmpty else { return nil }
        // The Model may have replaced the text since (a draft restored, a send): an index from the
        // old text is not this one's, and counts as the end.
        guard range.lowerBound <= text.endIndex, let unit = range.lowerBound.samePosition(in: text.utf16) else {
            return text.utf16.count
        }
        return text.utf16.distance(from: text.utf16.startIndex, to: unit)
    }

    private func fire(_ event: String, _ change: TextRevisions.Change) {
        tree?.fire(id, event, change.payload)
    }
}

private struct FieldRegion: UIViewRepresentable {
    let input: RevisionedText
    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        input.region = view
        return view
    }
    func updateUIView(_ uiView: UIView, context: Context) { input.region = uiView }
}

extension View {
    /// What every text control does with its node: take `value` by the revision rule, report focus
    /// and blur when the view handles them, and answer `focus`, `blur` and (when `select`) `select`.
    func hzTextControl(
        _ tree: Tree, _ node: Node, _ input: RevisionedText, focused: FocusState<Bool>.Binding, select: Bool = true
    ) -> some View {
        hzTextControl(tree, node, input, focus: Binding(get: { focused.wrappedValue }, set: { focused.wrappedValue = $0 }), select: select)
    }

    /// As above, for a field whose focus is a plain binding (the composer's UIKit text view).
    func hzTextControl(
        _ tree: Tree, _ node: Node, _ input: RevisionedText, focus focused: Binding<Bool>, select: Bool = true
    ) -> some View {
        background { FieldRegion(input: input).allowsHitTesting(false) }
            .onAppear { input.attach(tree, node) }
            .onChange(of: node.props["value"], initial: true) { _, value in
                input.attach(tree, node)
                input.receive(value)
            }
            .onChange(of: focused.wrappedValue) { _, now in
                let event = now ? "focus" : "blur"
                if tree.handles(node.id, event) { tree.fire(node.id, event) }
            }
            .hazelCommands(tree, node) { name, args in
                guard name == .blur || (!node.flag("disabled") && !(node.flag("secret") && node.flag("readOnly"))) else {
                    throw CommandError("disabled")
                }
                switch name {
                case .focus: focused.wrappedValue = true
                case .blur: focused.wrappedValue = false
                case .select where select:
                    try input.select(args)
                    focused.wrappedValue = true
                default: throw CommandError("\(node.tag) does not handle \(name.rawValue)")
                }
                if let editor = input.editor {
                    for _ in 0..<20 {
                        try Task.checkCancellation()
                        guard editor.window != nil, tree.node(node.id) === node else { throw CommandError("detached") }
                        if editor.isFirstResponder == (name != .blur) {
                            if name == .select {
                                let shown = editor.attributedText ?? NSAttributedString()
                                let start = ComposerMarkup.markdownOffset(editor.selectedRange.location, in: shown)
                                let end = ComposerMarkup.markdownOffset(NSMaxRange(editor.selectedRange), in: shown)
                                if Double(start) != args.object?["start"]?.number || Double(end) != args.object?["end"]?.number {
                                    try await Task.sleep(for: .milliseconds(16))
                                    continue
                                }
                                return ["focused": true, "start": .number(Double(start)), "end": .number(Double(end))]
                            }
                            return ["focused": .bool(editor.isFirstResponder)]
                        }
                        try await Task.sleep(for: .milliseconds(16))
                    }
                    throw CommandError("responder unavailable")
                }
                var setNativeRange = false
                for _ in 0..<20 {
                    try Task.checkCancellation()
                    guard input.region?.window != nil, tree.node(node.id) === node, !tree.insideRetiredSubtree(node.id)
                    else { throw CommandError("detached") }
                    let field = input.responder
                    if name == .blur {
                        if field == nil && !focused.wrappedValue { return ["focused": false] }
                    } else if let field, focused.wrappedValue {
                        if name != .select { return ["focused": true] }
                        // SwiftUI can reset the initial selection when the UIKit field takes
                        // focus. Apply the validated range to the active editor, then read it back.
                        if !setNativeRange, field.markedTextRange == nil,
                           let start = args.object?["start"]?.number, let end = args.object?["end"]?.number,
                           let lower = field.position(from: field.beginningOfDocument, offset: Int(start)),
                           let upper = field.position(from: field.beginningOfDocument, offset: Int(end)),
                           let range = field.textRange(from: lower, to: upper) {
                            field.selectedTextRange = range
                            setNativeRange = true
                            try await Task.sleep(for: .milliseconds(16))
                            continue
                        }
                        if let selected = field.selectedTextRange {
                            let start = field.offset(from: field.beginningOfDocument, to: selected.start)
                            let end = field.offset(from: field.beginningOfDocument, to: selected.end)
                            if args.object?["start"]?.number == Double(start), args.object?["end"]?.number == Double(end) {
                                return ["focused": true, "start": .number(Double(start)), "end": .number(Double(end))]
                            }
                        }
                    }
                    try await Task.sleep(for: .milliseconds(16))
                }
                throw CommandError("responder unavailable")
            }
    }
}
