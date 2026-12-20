import SwiftUI

// Owned by lane S2. The composer's suggestions (`suggestions`, `activeSuggestion`, `emptyText`) on iOS:
// the open trigger's list (`@` people, `:` emoji, `/` commands) in a card floating above the composer,
// as the web draws it above the field. A tap raises `pressSuggestion`; the hardware keyboard's arrows
// move `activeSuggestion` through the composer's `key` event.

struct ComposerSuggestion: Decodable, Equatable, Identifiable {
    struct Face: Decodable, Equatable {
        let name: String
        let initials: String
        var src: String?
    }

    let id: String
    let label: String
    var description: String?
    var group: String?
    var icon: String?
    var face: Face?
    var emoji: String?
}

struct ComposerSuggestions: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let tree: Tree
    let node: Node
    let sizeClass: TesseraTheme.SizeClass
    @Environment(\.colorScheme) private var scheme

    /// About five rows, then it scrolls.
    private static let maxHeight: CGFloat = 248

    var body: some View {
        let items = (try? node[prop: "suggestions"]?.decode([ComposerSuggestion].self)) ?? []
        let empty = node.string("emptyText") ?? ""
        let active = node.string("activeSuggestion")
        let panel = HazelControlStyles.composer.style(part: "suggestions", sizeClass: sizeClass)
        if !items.isEmpty || !empty.isEmpty {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if items.isEmpty {
                            Text(empty)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 8)
                                .frame(minHeight: 40)
                        }
                        ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                            if let group = item.group, group != (index > 0 ? items[index - 1].group : nil) {
                                Text(group.uppercased())
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 8)
                                    .padding(.top, index == 0 ? 2 : 8)
                                    .padding(.bottom, 2)
                                    .accessibilityAddTraits(.isHeader)
                            }
                            row(item, active: item.id == active).id(item.id)
                        }
                    }
                }
                .scrollIndicators(.hidden)
                .scrollBounceBehavior(.basedOnSize)
                .frame(maxHeight: Self.maxHeight)
                .fixedSize(horizontal: false, vertical: true)
                .onChange(of: active) { _, id in
                    guard let id else { return }
                    let style = HazelControlStyles.composer.style(sizeClass: sizeClass)
                    withAnimation(controlAnimation(style, reduceMotion: reduceMotion)) { proxy.scrollTo(id) }
                }
            }
            .hzControlBox(panel, scheme)
            .hzEnter("composer", part: "suggestions", sizeClass: sizeClass)
            .transition(.identity)
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Suggestions")
        }
    }

    private func row(_ item: ComposerSuggestion, active: Bool) -> some View {
        Button {
            UISelectionFeedbackGenerator().selectionChanged()
            tree.fire(node.id, "pressSuggestion", ["id": .string(item.id)])
        } label: {
            HStack(spacing: 10) {
                leading(item).frame(width: 28, height: 28)
                Text(item.label).font(.body.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                if let description = item.description, !description.isEmpty {
                    Text(description).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8)
            .frame(minHeight: 44)
            .background(
                RoundedRectangle(cornerRadius: TesseraTheme.resolvedRadius("lg"), style: .continuous)
                    .fill(TesseraTheme.resolvedColor(TesseraTheme.Colors.wash_strong).color)
                    .opacity(active ? 1 : 0)
            )
            .contentShape(.rect)
        }
        .buttonStyle(SuggestionRowStyle())
        .accessibilityLabel([item.label, item.description].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    @ViewBuilder private func leading(_ item: ComposerSuggestion) -> some View {
        if let emoji = item.emoji, !emoji.isEmpty {
            if emoji.hasPrefix("http") || emoji.hasPrefix("data:") || emoji.hasPrefix("file:") {
                Picture(src: emoji).frame(width: 24, height: 24).clipShape(.rect(cornerRadius: 4, style: .continuous))
            } else {
                Text(emoji).font(.system(size: 22))
            }
        } else if let face = item.face {
            AvatarFace(name: face.name, initials: face.initials, src: face.src, options: ["size": "sm"], sizeClass: sizeClass, side: 28)
        } else if let icon = item.icon {
            ControlIcon(name: icon, size: 18, color: .secondary)
        }
    }
}

private struct SuggestionRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.6 : 1)
    }
}
