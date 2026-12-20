import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). `ts:codeBlock`: a snippet outside a message
// (`web/primitives/content/codeBlock.ts`): a header with its `title` and, when `copyable`, the labelled
// copy button (raises `copy`; the screen copies through `Clipboard`; it reads "Copied" for 2s), then
// the code in the system monospace, scrolling sideways unless `wrap`. JSON is coloured with the
// `syntax-*` tokens (the web's Prism groups); other languages are drawn plain.
struct HzCodeBlock: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzInRow) private var inRow
    @State private var copied = false
    @State private var copies = 0

    /// How long the button reads "Copied".
    static let copiedFor: Duration = .seconds(2)

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let part = { (name: String?) in HazelControlStyles.codeBlock.style(part: name, sizeClass: sizeClass) }
        let root = part(nil), header = part("header"), codeStyle = part("code")
        let title = node.string("title") ?? ""
        let copyable = node.flag("copyable")
        let code = node.string("code") ?? ""
        let shape = RoundedRectangle(cornerRadius: root.radius ?? 8, style: .continuous)
        VStack(alignment: .leading, spacing: 0) {
            if !title.isEmpty || copyable {
                HStack(spacing: header.gap ?? 8) {
                    Text(title).hzText(part("title"), sizeClass).lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if copyable { copyButton(part("copy"), part("copyIcon"), sizeClass) }
                }
                .padding(.horizontal, header.paddingX ?? 12)
                .padding(.vertical, header.paddingY ?? 6)
                .overlay(alignment: .bottom) {
                    if let divider = header.divider { Rectangle().fill(divider.color).frame(height: 1) }
                }
            }
            codeView(code, codeStyle, sizeClass)
        }
        .foregroundStyle(root.color?.color ?? .primary)
        .frame(maxWidth: inRow ? nil : .infinity, alignment: .leading)
        .background(shape.fill(root.background?.color ?? .clear))
        .clipShape(shape)
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private func codeView(_ code: String, _ style: HazelStyle, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        let font = style.uiFont(sizeClass)
        let mono = UIFont(name: "Menlo-Regular", size: font.pointSize) ?? font
        let text = CodeHighlight.text(code, language: node.string("language") ?? "")
            .font(Font(mono))
        let gap = max(0, style.lineHeight(sizeClass) - mono.lineHeight)
        let lines = text.lineSpacing(gap)
            .padding(.vertical, gap / 2)
            .padding(.horizontal, style.paddingX ?? 16)
            .padding(.vertical, style.paddingY ?? 12)
            .accessibilityLabel(code)
        if node.flag("wrap") {
            lines.fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                lines.fixedSize()
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        }
    }

    private func copyButton(_ style: HazelStyle, _ icon: HazelStyle, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        let shape = RoundedRectangle(cornerRadius: style.radius ?? 6, style: .continuous)
        return Button(action: copy) {
            HStack(spacing: style.gap ?? 4) {
                HazelIcon(name: copied ? "check" : "copy", size: icon.size ?? 14)
                Text(copied ? "Copied" : "Copy").hzText(style, sizeClass).lineLimit(1)
            }
            .foregroundStyle(style.color?.color ?? .primary)
            .padding(.horizontal, style.paddingX ?? 8)
            .frame(minHeight: style.minHeight?.pointsValue ?? 24)
            .background(shape.fill(style.background?.color ?? .clear))
            // A 44pt target around the small button.
            .padding(.vertical, 10)
            .contentShape(Rectangle())
            .padding(.vertical, -10)
        }
        .buttonStyle(.plain)
        .fixedSize()
        .accessibilityLabel(copied ? "Copied" : "Copy")
    }

    /// Raises `copy` when the view handles it (the web copies nothing on its own either).
    private func copy() {
        guard tree.handles(node.id, "copy") else { return }
        tree.fire(node.id, "copy")
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        copied = true
        copies += 1
        let mine = copies
        Task { @MainActor in
            try? await Task.sleep(for: Self.copiedFor)
            if mine == copies { copied = false }
        }
    }
}

/// A small JSON tokenizer for code blocks, coloured as the web's Prism groups (`content/code.ts`): keys
/// (`property`) and numbers, booleans the constant ink, strings the string ink, `null` a keyword,
/// punctuation its own. Other languages come back as plain text.
enum CodeHighlight {
    static func text(_ code: String, language: String) -> Text {
        let lang = language.lowercased()
        guard lang == "json" || lang == "jsonc" || lang == "json5" else { return Text(verbatim: code) }
        var out = AttributedString()
        for (run, group) in json(code) {
            var piece = AttributedString(run)
            if let color = group.map(color) { piece.foregroundColor = color }
            out += piece
        }
        return Text(out)
    }

    private static func color(_ group: String) -> Color {
        let key: String = switch group {
        case "punctuation": TesseraTheme.Colors.syntax_punctuation
        case "constant": TesseraTheme.Colors.syntax_constant
        case "string": TesseraTheme.Colors.syntax_string
        case "keyword": TesseraTheme.Colors.syntax_keyword
        case "operator": TesseraTheme.Colors.syntax_operator
        default: TesseraTheme.Colors.syntax_comment
        }
        return TesseraTheme.resolvedColor(key).color
    }

    /// The code as runs and their ink group (nil: plain).
    static func json(_ code: String) -> [(String, String?)] {
        let chars = Array(code)
        var runs: [(String, String?)] = []
        var i = 0
        func emit(_ from: Int, _ to: Int, _ group: String?) { runs.append((String(chars[from..<to]), group)) }
        while i < chars.count {
            let c = chars[i]
            if c == "\"" {
                var j = i + 1
                while j < chars.count, chars[j] != "\"" { j += chars[j] == "\\" ? 2 : 1 }
                j = min(j + 1, chars.count)
                // A string followed by `:` is a key (Prism's `property`).
                var k = j
                while k < chars.count, chars[k] == " " || chars[k] == "\t" { k += 1 }
                emit(i, j, k < chars.count && chars[k] == ":" ? "constant" : "string")
                i = j
            } else if c == "-" || c.isNumber {
                var j = i + 1
                while j < chars.count, chars[j].isNumber || ".eE+-".contains(chars[j]) { j += 1 }
                emit(i, j, "constant")
                i = j
            } else if c.isLetter {
                var j = i
                while j < chars.count, chars[j].isLetter { j += 1 }
                let word = String(chars[i..<j])
                emit(i, j, word == "true" || word == "false" ? "constant" : word == "null" ? "keyword" : nil)
                i = j
            } else if "{}[],".contains(c) {
                emit(i, i + 1, "punctuation")
                i += 1
            } else if c == ":" {
                emit(i, i + 1, "operator")
                i += 1
            } else if c == "/", i + 1 < chars.count, chars[i + 1] == "/" {
                var j = i
                while j < chars.count, chars[j] != "\n" { j += 1 }
                emit(i, j, "comment")
                i = j
            } else {
                var j = i + 1
                while j < chars.count, chars[j].isWhitespace { j += 1 }
                emit(i, j, nil)
                i = j
            }
        }
        return runs
    }
}
