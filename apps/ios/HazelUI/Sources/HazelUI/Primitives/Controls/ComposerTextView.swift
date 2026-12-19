import SwiftUI
import UIKit

// Owned by lane S2. The composer's text on iOS: a `UITextView` that draws the draft's markdown tokens
// as the web's ProseMirror nodes draw them (`web/primitives/controls/composer/markdown.ts`): a custom
// emoji `![custom-emoji:name](url)` as its picture, a mention `@[userId|group|directive:id]` as
// `@Name`. Each token is one piece: the caret steps over it, a backspace takes all of it, and the
// Model still gets (and gives) markdown, so revisions, triggers and sending are unchanged.

/// One token's occurrence in the shown text: what it stands for in the markdown. A class, so two equal
/// tokens side by side stay two runs.
final class ComposerTokenValue: NSObject {
    let markdown: String
    init(markdown: String) { self.markdown = markdown }
}

enum ComposerMarkup {
    /// The web's `inlinePattern`.
    static let pattern = try! NSRegularExpression(
        pattern: #"@\[(userId|directive|group):([^\]]+)\]|!\[custom-emoji:([^\]]+)\]\(([^)]+)\)"#)
    static let token = NSAttributedString.Key("sh.hazel.composerToken")
    static let objectReplacement = "\u{FFFC}"

    struct Style {
        let font: UIFont
        let color: UIColor
        let lineSpacing: CGFloat
        let mentionColor: UIColor
        let mentionBackground: UIColor

        var base: [NSAttributedString.Key: Any] {
            let paragraph = NSMutableParagraphStyle()
            paragraph.lineSpacing = lineSpacing
            return [.font: font, .foregroundColor: color, .paragraphStyle: paragraph]
        }
    }

    /// The markdown as shown: tokens as pictures and `@Name`s (a mention whose name is unknown keeps its
    /// markdown, as an unknown member's does on the web).
    static func display(
        _ markdown: String, names: [String: String], style: Style, picture: (String) -> UIImage?
    ) -> NSAttributedString {
        let out = NSMutableAttributedString()
        let source = markdown as NSString
        var at = 0
        for match in pattern.matches(in: markdown, range: NSRange(location: 0, length: source.length)) {
            if match.range.location > at {
                out.append(NSAttributedString(
                    string: source.substring(with: NSRange(location: at, length: match.range.location - at)),
                    attributes: style.base))
            }
            let whole = source.substring(with: match.range)
            let value = ComposerTokenValue(markdown: whole)
            if match.range(at: 3).location != NSNotFound {
                let name = source.substring(with: match.range(at: 3))
                let url = source.substring(with: match.range(at: 4))
                out.append(emoji(name: name, image: picture(url), style: style, value: value))
            } else {
                let kind = source.substring(with: match.range(at: 1))
                let id = source.substring(with: match.range(at: 2))
                let label: String? = kind == "directive" ? id : names[id]
                if let label {
                    var attributes = style.base
                    attributes[.foregroundColor] = style.mentionColor
                    attributes[.backgroundColor] = style.mentionBackground
                    attributes[token] = value
                    out.append(NSAttributedString(string: "@\(label)", attributes: attributes))
                } else {
                    out.append(NSAttributedString(string: whole, attributes: style.base))
                }
            }
            at = match.range.location + match.range.length
        }
        if at < source.length {
            out.append(NSAttributedString(string: source.substring(from: at), attributes: style.base))
        }
        return out
    }

    /// A custom emoji: its picture a line tall on the baseline (blank until it arrives).
    private static func emoji(name: String, image: UIImage?, style: Style, value: ComposerTokenValue) -> NSAttributedString {
        let attachment = NSTextAttachment()
        let side = style.font.lineHeight
        attachment.image = image ?? UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in }
        attachment.bounds = CGRect(x: 0, y: style.font.descender, width: side, height: side)
        attachment.accessibilityLabel = ":\(name):"
        let piece = NSMutableAttributedString(attachment: attachment)
        piece.addAttributes(style.base, range: NSRange(location: 0, length: piece.length))
        piece.addAttribute(token, value: value, range: NSRange(location: 0, length: piece.length))
        return piece
    }

    /// The shown text back as markdown: each token run as its markdown, the rest as typed (a stray
    /// attachment character without a token is dropped).
    static func markdown(_ shown: NSAttributedString) -> String {
        var out = ""
        shown.enumerateAttribute(token, in: NSRange(location: 0, length: shown.length)) { value, range, _ in
            if let value = value as? ComposerTokenValue {
                out += value.markdown
            } else {
                out += (shown.string as NSString).substring(with: range).replacingOccurrences(of: objectReplacement, with: "")
            }
        }
        return out
    }

    /// Each run's lengths: shown (UTF-16) and in the markdown, in order.
    private static func runs(_ shown: NSAttributedString) -> [(shown: Int, markdown: Int)] {
        var runs: [(Int, Int)] = []
        shown.enumerateAttribute(token, in: NSRange(location: 0, length: shown.length)) { value, range, _ in
            if let value = value as? ComposerTokenValue {
                runs.append((range.length, (value.markdown as NSString).length))
            } else {
                runs.append((range.length, range.length))
            }
        }
        return runs
    }

    /// A shown offset as a markdown offset (inside a token: its end).
    static func markdownOffset(_ offset: Int, in shown: NSAttributedString) -> Int {
        var s = 0, m = 0
        for run in runs(shown) {
            if offset <= s { break }
            if offset < s + run.shown { return m + (run.shown == run.markdown ? offset - s : run.markdown) }
            s += run.shown
            m += run.markdown
        }
        return m
    }

    /// A markdown offset as a shown offset (inside a token: its end).
    static func shownOffset(_ offset: Int, in shown: NSAttributedString) -> Int {
        var s = 0, m = 0
        for run in runs(shown) {
            if offset <= m { break }
            if offset < m + run.markdown { return s + (run.shown == run.markdown ? offset - m : run.shown) }
            s += run.shown
            m += run.markdown
        }
        return s
    }

    /// The markdown with each token as one object-replacement character, and the caret moved to match:
    /// what the trigger scan reads, so a token's `@` or `:` never opens suggestions.
    static func collapsed(_ markdown: String, caret: Int) -> (text: String, caret: Int) {
        let source = markdown as NSString
        var out = "", at = 0, moved = caret
        for match in pattern.matches(in: markdown, range: NSRange(location: 0, length: source.length)) {
            out += source.substring(with: NSRange(location: at, length: match.range.location - at))
            out += objectReplacement
            let end = match.range.location + match.range.length
            if caret >= end { moved -= match.range.length - 1 } else if caret > match.range.location {
                moved = (out as NSString).length
            }
            at = end
        }
        out += source.substring(from: at)
        return (out, moved)
    }
}

/// The text view: Return, the arrows, Tab and Escape from a hardware keyboard go to the composer,
/// except while the keyboard composes a word (marked text): then they pick and accept candidates.
final class ComposerUITextView: UITextView {
    var onKey: ((String) -> Bool)?
    var onUnmark: (() -> Void)?

    override func unmarkText() {
        super.unmarkText()
        onUnmark?()
    }

    /// Whether suggestions are open (the arrows, Tab and Escape are theirs only then).
    var suggesting = false

    override var keyCommands: [UIKeyCommand]? {
        guard markedTextRange == nil else { return nil }
        var keys = [UIKeyCommand(input: "\r", modifierFlags: [], action: #selector(key(_:)))]
        if !suggesting {
            keys.append(UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(key(_:))))
            if text.isEmpty { keys.append(UIKeyCommand(input: UIKeyCommand.inputUpArrow, modifierFlags: [], action: #selector(key(_:)))) }
        }
        if suggesting {
            keys += [UIKeyCommand.inputUpArrow, UIKeyCommand.inputDownArrow, "\t", UIKeyCommand.inputEscape].map {
                UIKeyCommand(input: $0, modifierFlags: [], action: #selector(key(_:)))
            }
        }
        for each in keys { each.wantsPriorityOverSystemBehavior = true }
        return keys
    }

    @objc private func key(_ command: UIKeyCommand) {
        let name: String? = switch command.input {
        case "\r": "enter"
        case UIKeyCommand.inputUpArrow: "up"
        case UIKeyCommand.inputDownArrow: "down"
        case "\t": "tab"
        case UIKeyCommand.inputEscape: "escape"
        default: nil
        }
        if let name { _ = onKey?(name) }
    }
}

/// The composer's field: the shown text kept in step with `RevisionedText` (markdown).
struct ComposerTextView: UIViewRepresentable {
    let input: RevisionedText
    @Binding var focused: Bool
    let style: ComposerMarkup.Style
    let names: [String: String]
    let lineHeight: CGFloat
    let maxLines: Int
    let disabled: Bool
    let suggesting: Bool
    let onKey: (String) -> Bool

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> ComposerUITextView {
        let view = ComposerUITextView()
        view.backgroundColor = .clear
        view.textContainer.lineFragmentPadding = 0
        view.isScrollEnabled = false
        view.adjustsFontForContentSizeCategory = false
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        input.editor = view
        view.delegate = context.coordinator
        view.onUnmark = { [weak coordinator = context.coordinator] in
            coordinator?.reconcileDraft()
        }
        context.coordinator.view = view
        context.coordinator.parent = self
        context.coordinator.render(force: true)
        return view
    }

    func updateUIView(_ view: ComposerUITextView, context: Context) {
        let coordinator = context.coordinator
        coordinator.parent = self
        view.onKey = onKey
        view.suggesting = suggesting
        view.isEditable = !disabled
        let inset = max(0, (lineHeight - style.font.lineHeight) / 2)
        if view.textContainerInset.top != inset {
            view.textContainerInset = UIEdgeInsets(top: inset, left: 0, bottom: inset, right: 0)
        }
        view.typingAttributes = style.base
        coordinator.render(force: false)
        coordinator.applySelection()
        // Focus follows the binding (the `focus` and `blur` commands, a tap on the card), next turn:
        // first responder changes are not for the middle of an update.
        if focused != view.isFirstResponder {
            DispatchQueue.main.async {
                guard view.window != nil, self.focused != view.isFirstResponder else { return }
                if self.focused { view.becomeFirstResponder() } else { view.resignFirstResponder() }
            }
        }
    }

    /// One line, growing to `maxLines`, then it scrolls.
    func sizeThatFits(_ proposal: ProposedViewSize, uiView view: ComposerUITextView, context _: Context) -> CGSize? {
        let width = proposal.width ?? 320
        let fitted = view.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        let inset = view.textContainerInset.top + view.textContainerInset.bottom
        let most = CGFloat(maxLines) * style.font.lineHeight + CGFloat(maxLines - 1) * style.lineSpacing + inset
        let height = min(max(fitted, lineHeight), most)
        let scrolls = fitted > most
        if view.isScrollEnabled != scrolls { DispatchQueue.main.async { view.isScrollEnabled = scrolls } }
        return CGSize(width: width, height: height)
    }

    @MainActor
    final class Coordinator: NSObject, UITextViewDelegate {
        weak var view: ComposerUITextView?
        // Dynamic UIColors can be distinct instances on every layout pass.
        // Reinstalling attributed text in response invalidates layout again.
        private var shownRevision = -1
        private var shownFont: UIFont?
        private var shownSpacing: CGFloat?
        private var shownColors: [CGColor] = []
        var parent: ComposerTextView!
        /// The markdown and names last drawn, and the selection last reported to the Model.
        private var shownMarkdown: String?
        private var shownNames: [String: String] = [:]
        private var reported: TextSelection?
        private var pictures: Set<String> = []
        private var arrival: ObserverToken?

        override init() {
            super.init()
            arrival = ObserverToken(NotificationCenter.default.addObserver(forName: RowImages.loaded, object: nil, queue: .main) { [weak self] note in
                let url = note.object as? String
                MainActor.assumeIsolated {
                    guard let self, let url, self.pictures.contains(url) else { return }
                    self.render(force: true)
                }
            })
        }

        /// Draws the Model's markdown when it is not what is shown (a draft restored, a suggestion
        /// picked, a send), keeping the caret where it was relative to the text's end.
        func render(force: Bool) {
            guard let view, let parent else { return }
            let markdown = parent.input.text
            let revision = TesseraTheme.Runtime.shared.revision
            let style = parent.style
            let colors = [style.color, style.mentionColor, style.mentionBackground].map {
                $0.resolvedColor(with: view.traitCollection).cgColor
            }
            guard force || parent.input.deferredReplacement || shownMarkdown?.utf16.elementsEqual(markdown.utf16) != true || parent.names != shownNames ||
                  shownRevision != revision || shownFont != style.font || shownSpacing != style.lineSpacing ||
                  shownColors != colors else { return }
            // Never under the keyboard's marked text (a word being composed).
            guard view.markedTextRange == nil else { return }
            parent.input.deferredReplacement = false
            let before = view.attributedText ?? NSAttributedString()
            let tail = before.length - view.selectedRange.location - view.selectedRange.length
            let scale = view.window?.screen.scale ?? 3
            let pixels = Int(parent.style.font.lineHeight * scale)
            var wanted: Set<String> = []
            let shown = ComposerMarkup.display(markdown, names: parent.names, style: parent.style) { url in
                wanted.insert(url)
                return RowImages.shared.image(url, pixels: pixels)
            }
            pictures = wanted
            let previous = view.selectedRange
            let changed = shownMarkdown?.utf16.elementsEqual(markdown.utf16) != true
            shownRevision = revision
            shownColors = colors
            shownFont = style.font
            shownSpacing = style.lineSpacing
            shownMarkdown = markdown
            shownNames = parent.names
            view.attributedText = shown
            view.typingAttributes = parent.style.base
            let caret = changed && view.isFirstResponder ? max(0, shown.length - max(0, tail)) : min(previous.location, shown.length)
            view.selectedRange = NSRange(location: caret, length: changed ? 0 : min(previous.length, shown.length - caret))
            view.invalidateIntrinsicContentSize()
        }

        /// A `select` from the Model (markdown offsets), when it is not the one last reported.
        func applySelection() {
            guard let view, view.markedTextRange == nil, let parent, let selection = parent.input.selection, selection != reported,
                  case let .selection(range) = selection.indices else { return }
            let text = parent.input.text
            guard range.upperBound <= text.endIndex,
                  let lower = range.lowerBound.samePosition(in: text.utf16),
                  let upper = range.upperBound.samePosition(in: text.utf16) else { return }
            let shown = view.attributedText ?? NSAttributedString()
            let start = ComposerMarkup.shownOffset(text.utf16.distance(from: text.utf16.startIndex, to: lower), in: shown)
            let end = ComposerMarkup.shownOffset(text.utf16.distance(from: text.utf16.startIndex, to: upper), in: shown)
            reported = selection
            view.selectedRange = NSRange(location: start, length: max(0, end - start))
        }

        @discardableResult
        func reconcileDraft() -> Bool {
            guard parent?.input.deferredReplacement == true else { return false }
            render(force: true)
            return true
        }

        func textViewDidChange(_ view: UITextView) {
            guard let parent, !reconcileDraft() else { return }
            let markdown = ComposerMarkup.markdown(view.attributedText ?? NSAttributedString())
            shownMarkdown = markdown
            parent.input.type(markdown)
            report(view)
        }

        func textViewDidChangeSelection(_ view: UITextView) {
            if !reconcileDraft() { report(view) }
        }

        func textViewDidBeginEditing(_: UITextView) { if parent?.focused == false { parent.focused = true } }

        func textViewDidEndEditing(_: UITextView) { if parent?.focused == true { parent.focused = false } }

        /// An edit that touches a token takes all of it (a backspace after a mention removes the
        /// mention), and what is typed never carries a token.
        func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            guard let shown = view.attributedText, shown.length > 0 else { return true }
            var expanded = range
            let probe = range.length == 0 ? [] : [range.location, range.location + range.length - 1]
            for at in probe where at < shown.length {
                var run = NSRange()
                if shown.attribute(ComposerMarkup.token, at: at, effectiveRange: &run) is ComposerTokenValue {
                    expanded = NSUnionRange(expanded, run)
                }
            }
            // Typing inside a mention (not at its edges) replaces it too.
            if range.length == 0, range.location > 0, range.location < shown.length {
                var run = NSRange()
                if shown.attribute(ComposerMarkup.token, at: range.location, effectiveRange: &run) is ComposerTokenValue,
                   run.location < range.location {
                    expanded = NSUnionRange(expanded, run)
                }
            }
            view.typingAttributes = parent.style.base
            guard expanded != range else { return true }
            let next = NSMutableAttributedString(attributedString: shown)
            next.replaceCharacters(in: expanded, with: NSAttributedString(string: text, attributes: parent.style.base))
            view.attributedText = next
            view.selectedRange = NSRange(location: expanded.location + (text as NSString).length, length: 0)
            textViewDidChange(view)
            return false
        }

        /// The caret (or range) in markdown offsets, as `RevisionedText.selection`.
        private func report(_ view: UITextView) {
            guard let parent else { return }
            let shown = view.attributedText ?? NSAttributedString()
            let text = parent.input.text
            let units = text.utf16.count
            let start = min(units, ComposerMarkup.markdownOffset(view.selectedRange.location, in: shown))
            let end = min(units, ComposerMarkup.markdownOffset(view.selectedRange.location + view.selectedRange.length, in: shown))
            let lower = String.Index(utf16Offset: start, in: text), upper = String.Index(utf16Offset: max(start, end), in: text)
            let selection = lower == upper ? TextSelection(insertionPoint: lower) : TextSelection(range: lower ..< upper)
            reported = selection
            if parent.input.selection != selection { parent.input.selection = selection }
        }
    }
}

extension TesseraTheme.ThemedColor {
    /// The colour for UIKit, following the appearance.
    var uiColor: UIColor {
        let pair = resolved
        let light = pair.light.uiColor, dark = pair.dark.uiColor
        return UIColor { $0.userInterfaceStyle == .dark ? dark : light }
    }
}
