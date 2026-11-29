import SwiftUI

// Owned by lane S2. `hz:choiceGroup`: one choice or several (`multiple`) in one of the recipe's looks.
// A single choice in the `segmented` style is the system segmented control (a `Picker`); every other
// look is the recipe's own rows: radio or checkbox rows (`list`), cards (in `columns` on the regular
// size class, a joined column otherwise), wrapping chips, or colour swatches. Controlled: a tap raises
// `change {selected}` (several in the options' order, as the web) and what shows follows `selected`.
// Each option is a button to VoiceOver, its traits saying whether it is chosen.
struct HzChoiceGroup: View {
    let tree: Tree
    let node: Node
    @State private var changes = 0
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    struct Choice: Decodable, Hashable {
        let value: String
        let label: String
        var description: String? = nil
        var icon: String? = nil
        var image: String? = nil
        var swatch: String? = nil
        var badge: Double? = nil
        var disabled: Bool? = nil
    }

    var body: some View {
        let sizeClass = HazelTheme.SizeClass(horizontalSizeClass)
        let choices = (try? node.props["options"]?.decode([Choice].self)) ?? []
        let selected = (node.props["selected"]?.array ?? []).compactMap(\.string)
        let multiple = node.flag("multiple"), disabled = node.flag("disabled")
        let style = Self.styles.contains(node.string("style") ?? "") ? node.string("style")! : "list"
        let columns = node.string("columns") ?? "1"
        let options = ["style": style, "columns": columns]
        let flags: Set<String> = multiple ? ["multiple"] : []
        let states: Set<HazelTheme.State> = disabled ? [.disabled] : []
        let recipe = HazelTheme.Recipes.choiceGroup
        let part = { (name: String?) in
            recipe.style(part: name, options: options, flags: flags, states: states, sizeClass: sizeClass)
        }
        let root = part(nil)
        let label = node.string("label"), description = node.string("description"), error = node.string("error")
        let group = ChoiceOptions(
            tree: tree, node: node, choices: choices, selected: selected, multiple: multiple, disabled: disabled,
            style: style, columns: Int(columns) ?? 1, options: options, flags: flags, states: states,
            invalid: error != nil, sizeClass: sizeClass, changed: { changes += 1 })

        return VStack(alignment: root.horizontalAlignment(), spacing: root.rowGap ?? 0) {
            if let label, !node.flag("labelHidden") {
                Text(label).hzText(part("label"), sizeClass).accessibilityHidden(true)
            }
            if let description {
                Text(description).hzText(part("description"), sizeClass).fixedSize(horizontal: false, vertical: true)
            }
            group
                .accessibilityElement(children: .contain)
                .accessibilityLabel(label ?? "")
            if let error {
                Text(error).hzText(part("error"), sizeClass).fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: root.fill == true ? .infinity : nil, alignment: .leading)
        .opacity(root.opacity ?? 1)
        .sensoryFeedback(.selection, trigger: changes)
    }

    static let styles: Set<String> = ["list", "cards", "segmented", "chips", "swatches"]
}

/// The options in the style's arrangement, and what a tap on one sends.
private struct ChoiceOptions: View {
    let tree: Tree
    let node: Node
    let choices: [HzChoiceGroup.Choice]
    let selected: [String]
    let multiple: Bool
    let disabled: Bool
    let style: String
    let columns: Int
    let options: [String: String]
    let flags: Set<String>
    let states: Set<HazelTheme.State>
    let invalid: Bool
    let sizeClass: HazelTheme.SizeClass
    let changed: () -> Void

    var body: some View {
        let container = HazelTheme.Recipes.choiceGroup.style(
            part: "options", options: options, flags: flags, states: states, sizeClass: sizeClass)
        // The system segmented control holds text only, and cannot disable one segment.
        if style == "segmented", !multiple, choices.allSatisfy({ $0.disabled != true }) {
            segmented
        } else {
            switch style {
            case "segmented":
                HStack(spacing: container.gap ?? 0) { ForEach(choices, id: \.value) { option($0) } }
                    .padding(.horizontal, container.paddingX ?? 0)
                    .padding(.vertical, container.paddingY ?? 0)
                    .background(container.shape.fill(container.background?.color ?? .clear))
            case "chips", "swatches":
                Flow(spacing: container.gap ?? 0, lineSpacing: container.rowGap ?? 0) {
                    ForEach(choices, id: \.value) { option($0) }
                }
            case "cards" where columns > 1 && sizeClass == .regular:
                LazyVGrid(
                    columns: Array(repeating: GridItem(.flexible(), spacing: container.gap ?? 0, alignment: .top), count: columns),
                    spacing: container.rowGap ?? 0
                ) {
                    ForEach(choices, id: \.value) { option($0).frame(maxHeight: .infinity, alignment: .top) }
                }
            case "cards" where columns == 1:
                // One joined, ringed column: inner edges square, each card over the one before by a hairline.
                VStack(spacing: -1) {
                    ForEach(Array(choices.enumerated()), id: \.element.value) { index, choice in
                        option(choice, joined: (index == 0, index == choices.count - 1))
                            .zIndex(selected.contains(choice.value) ? 1 : 0)
                    }
                }
            default:
                VStack(alignment: .leading, spacing: container.rowGap ?? 0) {
                    ForEach(choices, id: \.value) { option($0) }
                }
            }
        }
    }

    /// A single choice as `UISegmentedControl`, in the recipe's track colour.
    private var segmented: some View {
        let binding = Binding(get: { selected.first ?? "" }, set: { choose($0) })
        return Picker(node.string("label") ?? "", selection: binding) {
            ForEach(choices, id: \.value) { choice in
                Text(choice.badge.map { "\(choice.label) \(HzSlider.format($0))" } ?? choice.label).tag(choice.value)
            }
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .disabled(disabled)
    }

    private func option(_ choice: HzChoiceGroup.Choice, joined: (first: Bool, last: Bool)? = nil) -> some View {
        let on = selected.contains(choice.value)
        let off = disabled || choice.disabled == true
        return Button { choose(choice.value) } label: { EmptyView() }
            .buttonStyle(OptionFace(
                choice: choice, on: on, off: off, multiple: multiple, style: style, options: options,
                flags: flags, states: states, invalid: invalid, joined: joined, sizeClass: sizeClass))
            .disabled(off)
            .accessibilityLabel(choice.label)
            .accessibilityHint(style == "segmented" || style == "chips" ? "" : choice.description ?? "")
            .accessibilityAddTraits(on ? [.isSelected] : [])
            .accessibilityAddTraits(multiple ? [.isToggle] : [])
    }

    private func choose(_ value: String) {
        if multiple {
            var on = Set(selected)
            if on.contains(value) { on.remove(value) } else { on.insert(value) }
            send(choices.map(\.value).filter { on.contains($0) })
        } else if selected != [value] {
            send([value])
        }
    }

    private func send(_ next: [String]) {
        tree.fire(node.id, "change", ["selected": .array(next.map { .string($0) })])
        changed()
    }
}

/// One option drawn from its parts, for the option's own states (selected, disabled, pressed, hover).
private struct OptionFace: ButtonStyle {
    let choice: HzChoiceGroup.Choice
    let on: Bool
    let off: Bool
    let multiple: Bool
    let style: String
    let options: [String: String]
    let flags: Set<String>
    let states: Set<HazelTheme.State>
    let invalid: Bool
    let joined: (first: Bool, last: Bool)?
    let sizeClass: HazelTheme.SizeClass

    func makeBody(configuration: Configuration) -> some View {
        Face(face: self, pressed: configuration.isPressed)
    }

    private struct Face: View {
        let face: OptionFace
        let pressed: Bool
        @State private var hovering = false
        @Environment(\.colorScheme) private var scheme
        @Environment(\.accessibilityReduceMotion) private var reduceMotion

        var body: some View {
            var own: Set<HazelTheme.State> = []
            if face.on { own.insert(.selected) }
            if face.off { own.insert(.disabled) }
            if hovering || pressed { own.insert(.hover) }
            let part = { (name: String) in
                HazelTheme.Recipes.choiceGroup.style(
                    part: name, options: face.options, flags: face.flags, states: face.states,
                    partStates: ["option": own], sizeClass: face.sizeClass)
            }
            let option = part("option")
            // An option disabled inside an enabled group dims on its own (the web's renderer CSS).
            let dim = face.off && !face.states.contains(.disabled)
            let content = Group {
                switch face.style {
                case "swatches": swatch(part)
                case "cards": card(part, option)
                case "segmented", "chips": chip(part, option)
                default: row(part, option)
                }
            }
            return content
                .opacity(dim ? 0.5 : 1)
                .contentShape(.rect.inset(by: -6))
                .onHover { hovering = $0 }
                .animation(controlAnimation(option.transition ?? 0.15, reduceMotion: reduceMotion), value: own)
        }

        /// Radio or checkbox rows: the indicator in a line-high cell, an icon, the words, a count.
        private func row(_ part: (String) -> HazelTheme.Style, _ option: HazelTheme.Style) -> some View {
            HStack(alignment: option.verticalAlignment(), spacing: option.gap ?? 0) {
                indicator(part)
                icon(part)
                words(part)
                badge(part)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }

        /// A ringed card: icon, words, count, then the check for several.
        private func card(_ part: (String) -> HazelTheme.Style, _ option: HazelTheme.Style) -> some View {
            let radius = option.radius ?? 8
            let shape = UnevenRoundedRectangle(
                topLeadingRadius: face.joined.map { $0.first ? radius : 0 } ?? radius,
                bottomLeadingRadius: face.joined.map { $0.last ? radius : 0 } ?? radius,
                bottomTrailingRadius: face.joined.map { $0.last ? radius : 0 } ?? radius,
                topTrailingRadius: face.joined.map { $0.first ? radius : 0 } ?? radius,
                style: .continuous)
            return HStack(alignment: option.verticalAlignment(), spacing: option.gap ?? 0) {
                icon(part)
                words(part)
                badge(part)
                if face.multiple { indicator(part) }
            }
            .padding(.horizontal, option.paddingX ?? 0)
            .padding(.vertical, option.paddingY ?? 0)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(shape.fill(option.background?.color ?? .clear))
            .overlay { if let ring = option.ring { shape.strokeBorder(ring.color, lineWidth: 1) } }
            .contentShape(shape)
        }

        /// A segment or a chip: icon, label and count on one line in the option's box.
        private func chip(_ part: (String) -> HazelTheme.Style, _ option: HazelTheme.Style) -> some View {
            let selectedSegment = face.style == "segmented" && face.on
            return HStack(spacing: option.gap ?? 0) {
                icon(part)
                Text(face.choice.label).hzText(part("optionLabel"), face.sizeClass).lineLimit(1)
                badge(part)
            }
            .frame(minHeight: option.minHeight)
            .padding(.horizontal, option.paddingX ?? 0)
            .background(option.shape.fill(option.background?.color ?? .clear))
            .overlay {
                if let width = option.borderWidth, let color = option.borderColor {
                    option.shape.strokeBorder(color.color, lineWidth: width)
                }
            }
            // A chosen segment's raised edge (renderer CSS: a 10% `fg` hairline and the `xs` shadow).
            .overlay { if selectedSegment { option.shape.stroke(HazelTheme.Colors.fg.color.opacity(0.1), lineWidth: 1) } }
            .hzShadow(selectedSegment ? "xs" : nil, option.shape, scheme)
            .fixedSize()
        }

        /// A colour swatch: the user's colour (data) in the ringed circle, outlined while chosen.
        private func swatch(_ part: (String) -> HazelTheme.Style) -> some View {
            let box = part("box")
            let size = box.size ?? 32
            return Circle()
                .fill(face.choice.swatch.flatMap(Color.init(hex:)) ?? .clear)
                .overlay { if let ring = box.ring { Circle().strokeBorder(ring.color, lineWidth: 1) } }
                .frame(width: size, height: size)
                .padding(2)
                .overlay { if face.on { Circle().strokeBorder(HazelTheme.Colors.ring.color, lineWidth: 2).padding(-2) } }
                .padding(2)
        }

        /// The radio dot or the checkbox's check, in the box.
        private func indicator(_ part: (String) -> HazelTheme.Style) -> some View {
            let cell = part("indicator"), box = part("box"), mark = part("mark")
            let size = box.size ?? 18, markSize = mark.size ?? 8
            let shape = box.shape
            let invalid = face.invalid
            return ZStack {
                shape.fill((invalid && face.on ? HazelTheme.Colors.danger : box.background)?.color ?? .clear)
                if let ring = invalid ? HazelTheme.Colors.invalidBorder : box.ring {
                    shape.strokeBorder(ring.color, lineWidth: 1)
                }
                if face.multiple {
                    if face.on { ControlIcon(name: "check", size: markSize, color: box.color?.color ?? .white) }
                } else {
                    mark.shape.fill(mark.background?.color ?? .clear).frame(width: markSize, height: markSize)
                }
            }
            .frame(width: size, height: size)
            .frame(minHeight: cell.minHeight)
            .accessibilityHidden(true)
        }

        @ViewBuilder private func icon(_ part: (String) -> HazelTheme.Style) -> some View {
            if let name = face.choice.icon {
                let style = part("optionIcon")
                ControlIcon(name: name, size: style.size ?? 20, color: style.color?.color ?? .secondary)
                    .frame(width: style.size ?? 20, height: style.size ?? 20)
                    .accessibilityHidden(true)
            }
        }

        private func words(_ part: (String) -> HazelTheme.Style) -> some View {
            let text = part("optionText")
            return VStack(alignment: .leading, spacing: text.rowGap ?? 0) {
                Text(face.choice.label).hzText(part("optionLabel"), face.sizeClass)
                    .fixedSize(horizontal: false, vertical: true)
                if let description = face.choice.description {
                    Text(description).hzText(part("optionDescription"), face.sizeClass)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }

        @ViewBuilder private func badge(_ part: (String) -> HazelTheme.Style) -> some View {
            if let count = face.choice.badge {
                Text(HzSlider.format(count)).hzText(part("optionBadge"), face.sizeClass)
            }
        }
    }
}

/// Rows that wrap: each child at its own size, left to right, a new line when the next would overflow.
private struct Flow: Layout {
    let spacing: CGFloat
    let lineSpacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews)
        let width = rows.map(\.width).max() ?? 0
        let height = rows.map(\.height).reduce(0, +) + lineSpacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews) {
            var x = bounds.minX
            for index in row.items {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: .init(size))
                x += size.width + spacing
            }
            y += row.height + lineSpacing
        }
    }

    private struct Row { var items: [Int] = [], width: CGFloat = 0, height: CGFloat = 0 }

    private func arrange(width: CGFloat, _ subviews: Subviews) -> [Row] {
        var rows: [Row] = [], row = Row()
        for (index, subview) in subviews.enumerated() {
            let size = subview.sizeThatFits(.unspecified)
            let next = row.items.isEmpty ? size.width : row.width + spacing + size.width
            if !row.items.isEmpty, next > width {
                rows.append(row)
                row = Row()
            }
            row.width = row.items.isEmpty ? size.width : row.width + spacing + size.width
            row.height = max(row.height, size.height)
            row.items.append(index)
        }
        if !row.items.isEmpty { rows.append(row) }
        return rows
    }
}

private extension Color {
    /// `#rrggbb` (a swatch's colour, data the user chose), nil for anything else.
    init?(hex: String) {
        guard hex.count == 7, hex.first == "#", let rgb = UInt32(hex.dropFirst(), radix: 16) else { return nil }
        self.init(
            red: Double((rgb >> 16) & 0xFF) / 255, green: Double((rgb >> 8) & 0xFF) / 255,
            blue: Double(rgb & 0xFF) / 255)
    }
}
