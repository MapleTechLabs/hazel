import CoreText
import SwiftUI

// `ts:emojiPicker` on iOS (lane S3). iOS has no emoji picker but the keyboard's, so presented it is a
// system sheet laid out like the emoji keyboard: a search field, the screen's categories (`categories`:
// the recently used first, then custom emoji with their images, then the full set) under small titles,
// and a bar of category symbols along the bottom that jumps to each. `loading` shows a spinner, `error`
// says why with "Try again" (`retry`). A pick raises `select` (with a light tap), a swipe down `dismiss`.
// Given no `categories` it draws the small built-in set. In place (specimens) it draws the panel,
// fading in (`fadeIn`).
struct HzEmojiPicker: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal

    /// The web's renderer-owned panel height (24rem, `focus/surface.ts`) in place.
    private static let inPlaceHeight: CGFloat = 384

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let panel = HazelControlStyles.emojiPicker.style(part: "panel", sizeClass: sizeClass)
        if node.overlayInPlace {
            if node[prop: "open"]?.bool == true {
                EmojiPanel(tree: tree, node: node, content: EmojiPickerContent(node: node), sizeClass: sizeClass, sheet: false)
                    .frame(height: Self.inPlaceHeight)
                    .hzOverlayPanel(panel)
                    .hzEnter("emojiPicker", part: "panel", sizeClass: sizeClass)
            }
        } else {
            Color.clear.frame(width: 0, height: 0)
                .sheet(isPresented: overlayDismissBinding(tree, node, node[prop: "open"]?.bool == true)) {
                    EmojiPanel(tree: tree, node: node, content: EmojiPickerContent(node: node), sizeClass: sizeClass, sheet: true)
                        .presentationDetents([.medium, .large])
                        .presentationDragIndicator(.visible)
                        .presentationContentInteraction(.scrolls)
                }
        }
    }
}

/// One emoji the picker offers: a character, or a custom emoji's image (`:name:` as its `emoji`).
struct PickerEmojiItem: Equatable, Decodable {
    let emoji: String
    let name: String
    var image: String?
    var keywords: [String]?
}

struct PickerEmojiCategory: Equatable, Decodable {
    let label: String
    let emojis: [PickerEmojiItem]
    var recent: Bool?
}

/// What the screen gave the picker: its categories (else the built-in set), and whether they are
/// still loading or failed to.
struct EmojiPickerContent: Equatable {
    let categories: [PickerEmojiCategory]
    let loading: Bool
    let error: String?

    @MainActor init(node: Node) {
        let given = node[prop: "categories"].flatMap(Self.decoded)
        categories = given ?? OverlayEmojiData.builtIn.map { category in
            PickerEmojiCategory(
                label: category.label,
                emojis: category.emojis.map { PickerEmojiItem(emoji: $0.emoji, name: $0.name) })
        }
        loading = node[prop: "loading"]?.bool == true
        error = node[prop: "error"]?.string.flatMap { $0.isEmpty ? nil : $0 }
    }

    /// The last categories decoded, by their wire value: the set is large (every emoji), and the panel
    /// draws again on every keystroke of its search.
    @MainActor private static var last: (value: JSONValue, categories: [PickerEmojiCategory]?)?

    @MainActor private static func decoded(_ value: JSONValue) -> [PickerEmojiCategory]? {
        if let last, last.value == value { return last.categories }
        let categories = (try? value.decode([PickerEmojiCategory].self)).map(EmojiSupport.drawable)
        last = (value, categories)
        return categories
    }

    /// Categories narrowed to `query`, best matches first (the web's `searchEmoji`: the name 10, each
    /// matching keyword 1); the recently used drop out while searching, as do categories left empty.
    func search(_ query: String) -> [PickerEmojiCategory] {
        let wanted = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard !wanted.isEmpty else { return categories }
        return categories.compactMap { category in
            guard category.recent != true else { return nil }
            let scored = category.emojis
                .map { each in
                    (each, (each.name.lowercased().contains(wanted) ? 10 : 0)
                        + (each.keywords ?? []).filter { $0.lowercased().contains(wanted) }.count)
                }
                .filter { $0.1 > 0 }
            guard !scored.isEmpty else { return nil }
            // Stable: equal scores keep the set's order.
            let sorted = scored.enumerated().sorted { a, b in
                a.element.1 != b.element.1 ? a.element.1 > b.element.1 : a.offset < b.offset
            }
            return PickerEmojiCategory(label: category.label, emojis: sorted.map(\.element.0), recent: nil)
        }
    }

    /// The emoji keyboard's symbol for a category, by its title.
    static func symbol(_ label: String) -> String {
        let label = label.lowercased()
        let symbols: [(String, String)] = [
            ("recent", "clock"), ("frequent", "clock"), ("custom", "sparkles"), ("smile", "face.smiling"),
            ("people", "hand.wave"), ("body", "hand.wave"), ("animal", "leaf"), ("nature", "leaf"),
            ("food", "fork.knife"), ("drink", "fork.knife"), ("activit", "basketball"), ("travel", "car"),
            ("place", "car"), ("object", "lightbulb"), ("symbol", "heart"), ("flag", "flag"),
        ]
        return symbols.first { label.contains($0.0) }?.1 ?? "circle.grid.2x2"
    }
}

/// Which emoji this system's font draws: the screen's set follows the newest Unicode, and an emoji newer
/// than the iOS release shows as a box with a question mark.
@MainActor
enum EmojiSupport {
    private static var known: [String: Bool] = [:]
    private static let font = CTFontCreateWithName("AppleColorEmoji" as CFString, 32, nil)

    /// The categories without the emoji the font lacks (custom emoji, drawn from images, all stay).
    static func drawable(_ categories: [PickerEmojiCategory]) -> [PickerEmojiCategory] {
        categories.compactMap { category in
            let emojis = category.emojis.filter { $0.image != nil || draws($0.emoji) }
            return emojis.isEmpty ? nil
                : PickerEmojiCategory(label: category.label, emojis: emojis, recent: category.recent)
        }
    }

    /// The whole sequence lays out as one glyph the font has: a ZWJ sequence, flag or skin tone newer
    /// than the font comes apart into its pieces (or a missing glyph), which a per-code-point check
    /// would let through.
    static func draws(_ emoji: String) -> Bool {
        if let hit = known[emoji] { return hit }
        let line = CTLineCreateWithAttributedString(
            NSAttributedString(string: emoji, attributes: [.init(kCTFontAttributeName as String): font]))
        var ok = CTLineGetGlyphCount(line) == 1
        if ok, let runs = CTLineGetGlyphRuns(line) as? [CTRun] {
            for run in runs {
                var glyphs = [CGGlyph](repeating: 0, count: CTRunGetGlyphCount(run))
                CTRunGetGlyphs(run, CFRange(location: 0, length: 0), &glyphs)
                // A run in another font is a fallback, not the emoji face.
                let face = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName]
                let name = face.map { CTFontCopyPostScriptName($0 as! CTFont) as String }
                if glyphs.contains(0) || name != (CTFontCopyPostScriptName(font) as String) { ok = false }
            }
        }
        known[emoji] = ok
        return ok
    }
}

private struct EmojiPanel: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let tree: Tree
    let node: Node
    let content: EmojiPickerContent
    let sizeClass: TesseraTheme.SizeClass
    /// Presented as the system sheet (the keyboard's layout), else the panel in place.
    let sheet: Bool
    @State private var query = ""
    @State private var picked = 0
    @FocusState private var searching: Bool

    /// The emoji keyboard's cell and glyph.
    private static let cell: CGFloat = 44
    private static let glyph: CGFloat = 32

    var body: some View {
        let shown = content.search(query)
        VStack(spacing: 0) {
            searchField
                .padding(.horizontal, 16)
                .padding(.top, sheet ? 20 : 10)
                .padding(.bottom, 8)
            ScrollViewReader { proxy in
                VStack(spacing: 0) {
                    results(shown)
                    if sheet, query.isEmpty, !content.loading, content.error == nil, content.categories.count > 1 {
                        categoryBar(proxy)
                    }
                }
            }
        }
        .sensoryFeedback(.selection, trigger: picked)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Emoji picker")
    }

    private var searchField: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            TextField("Search Emoji", text: $query)
                .textFieldStyle(.plain)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
                .focused($searching)
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .font(.body)
        .padding(.horizontal, 10)
        .frame(height: 36)
        .background(TesseraTheme.resolvedColor(TesseraTheme.Colors.field).color, in: .rect(cornerRadius: 10, style: .continuous))
    }

    @ViewBuilder private func results(_ shown: [PickerEmojiCategory]) -> some View {
        if content.loading {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let error = content.error {
            VStack(spacing: 12) {
                Text(error).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                Button("Try again") { tree.fire(node.id, "retry") }
                    .buttonStyle(.bordered)
            }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if shown.isEmpty {
            Text("No emoji found")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(shown.enumerated()), id: \.offset) { index, category in
                        section(category).id(index)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.bottom, 12)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.immediately)
        }
    }

    private func section(_ category: PickerEmojiCategory) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(category.label.uppercased())
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 6)
                .padding(.top, 12)
                .accessibilityAddTraits(.isHeader)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: Self.cell), spacing: 0)], alignment: .leading, spacing: 0) {
                ForEach(Array(category.emojis.enumerated()), id: \.offset) { _, item in
                    Button {
                        picked += 1
                        tree.fire(node.id, "select", ["emoji": .string(item.emoji)])
                    } label: {
                        glyph(item)
                            .frame(width: Self.cell, height: Self.cell)
                            .contentShape(.rect)
                    }
                    .buttonStyle(EmojiCellStyle())
                    .accessibilityLabel(item.name)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(category.label)
    }

    @ViewBuilder private func glyph(_ item: PickerEmojiItem) -> some View {
        if let image = item.image, !image.isEmpty {
            // The app's picture (remote, a held file, or an SVG data URL), as custom emoji draw in messages.
            Picture(src: image)
                .frame(width: 28, height: 28)
                .clipShape(.rect(cornerRadius: 4, style: .continuous))
        } else {
            Text(item.emoji).font(.system(size: Self.glyph))
        }
    }

    /// The emoji keyboard's row of category symbols: one tap scrolls to the category.
    private func categoryBar(_ proxy: ScrollViewProxy) -> some View {
        HStack(spacing: 0) {
            ForEach(Array(content.categories.enumerated()), id: \.offset) { index, category in
                Button {
                    searching = false
                    withAnimation(controlAnimation(TesseraTheme.durationSeconds("normal"), reduceMotion: reduceMotion)) { proxy.scrollTo(index, anchor: .top) }
                } label: {
                    Image(systemName: EmojiPickerContent.symbol(category.label))
                        .font(.system(size: 17))
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(category.label)
            }
        }
        .padding(.horizontal, 8)
        .background(alignment: .top) { Divider() }
    }
}

/// A cell pressed: the keyboard's rounded highlight behind the glyph.
private struct EmojiCellStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(TesseraTheme.resolvedColor(TesseraTheme.Colors.wash_strong).color)
                    .opacity(configuration.isPressed ? 1 : 0)
            )
            .scaleEffect(configuration.isPressed ? 0.92 : 1)
            .animation(controlAnimation(TesseraTheme.durationSeconds("micro"), reduceMotion: reduceMotion), value: configuration.isPressed)
    }
}
