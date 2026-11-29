import SwiftUI

// Owned by lane S4. `hz:screen`: a title bar over its content, a back button (`back` raises `back`)
// and a `toolbar` slot at the bar's end, `barLeading` at its start. Inside `navigation` or `splitView`
// the bar is the system one, each slot one of its (glass) items.
struct HzScreen: View {
    let tree: Tree
    let node: Node

    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.hzNavigationBar) private var navigationBar
    @Environment(\.hzStackRoot) private var stackRoot

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = HazelTheme.SizeClass(horizontalSizeClass)
        let root = HazelTheme.Recipes.screen.style(sizeClass: sizeClass)
        let title = node[prop: "title"]?.string ?? ""
        if navigationBar {
            let lead = tree.slot("barLeading", of: node).flatMap { $0.children.isEmpty ? nil : $0 }
            // A tab's own page names itself at the bar's start (Slack's), unless its start is taken.
            let leadingTitle = stackRoot && !title.isEmpty && lead == nil
            let titleStyle = HazelTheme.Recipes.screen.style(part: "title", options: ["surface": "page"], sizeClass: sizeClass)
            // The system bar keeps the swipe back; its back button belongs to the stack (`pop`).
            ScreenContent(tree: tree, node: node, sizeClass: sizeClass)
                // A screen inside this one (a framed page's own) is not the stack's root.
                .environment(\.hzStackRoot, false)
                .background(root.background?.color ?? .clear)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                // The web's header: the screen's own fill under the bar, not glass.
                .toolbarBackground(root.background?.color ?? .clear, for: .navigationBar)
                .toolbarBackground(.visible, for: .navigationBar)
                // The start's own title (a bubble, the root's name) replaces the centred one.
                .toolbar(removing: leadingTitle || lead != nil ? .title : nil)
                .toolbar {
                    if leadingTitle {
                        ToolbarItem(placement: .topBarLeading) {
                            // iOS's root-title size (Slack's), in the theme's ink.
                            Text(title)
                                .font(.title2.weight(.bold))
                                .foregroundStyle(titleStyle.color?.color ?? Color.primary)
                                .fixedSize()
                        }
                        .sharedBackgroundVisibility(.hidden)
                    }
                    // An empty slot is no item: the system would draw an empty glass capsule.
                    // The web's ink for the bar's glyphs (`fg`), not the system's accent tint.
                    if let lead {
                        // Its natural width: a bar item is offered none of its own (a row would collapse).
                        ToolbarItem(placement: .topBarLeading) {
                            ChildrenView(tree: tree, node: lead).tint(.primary).fixedSize(horizontal: true, vertical: false)
                                .environment(\.hzBarItem, true)
                        }
                    }
                    if let tools = tree.slot("toolbar", of: node), !tools.children.isEmpty {
                        ToolbarItem(placement: .topBarTrailing) {
                            ChildrenView(tree: tree, node: tools).tint(.primary).environment(\.hzBarItem, true)
                        }
                    }
                }
        } else {
            VStack(alignment: .leading, spacing: 0) {
                ScreenHeader(tree: tree, node: node, title: title, back: node[prop: "back"]?.bool == true,
                             sizeClass: sizeClass)
                ScreenContent(tree: tree, node: node, sizeClass: sizeClass)
            }
            .background(root.background?.color ?? .clear)
        }
    }
}

/// The web's title bar: back button, the `barLeading` slot, title, toolbar slot, over a hairline.
private struct ScreenHeader: View {
    let tree: Tree
    let node: Node
    let title: String
    let back: Bool
    let sizeClass: HazelTheme.SizeClass

    @State private var hovering = false

    var body: some View {
        let recipe = HazelTheme.Recipes.screen
        let header = recipe.style(part: "header", sizeClass: sizeClass)
        let titleStyle = recipe.style(part: "title", sizeClass: sizeClass)
        let toolbar = recipe.style(part: "toolbar", sizeClass: sizeClass)
        HStack(spacing: header.gap ?? 0) {
            if back {
                Button { tree.fire(node.id, "back") } label: { EmptyView() }
                    .buttonStyle(PressStyle { pressed in backFace(pressed: pressed) })
                    .onHover { hovering = $0 }
                    .accessibilityLabel("Back")
            }
            // As the web draws it: before the title, at its natural width.
            if let lead = tree.slot("barLeading", of: node), !lead.children.isEmpty {
                HStack(spacing: toolbar.gap ?? 0) { ChildrenView(tree: tree, node: lead) }
                    .fixedSize(horizontal: true, vertical: false)
                    .environment(\.hzInRow, true)
            }
            Text(title)
                .lineLimit(1)
                .hzText(titleStyle, sizeClass)
                .opacity(titleStyle.opacity ?? 1)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: toolbar.gap ?? 0) { SlotView(tree: tree, node: node, name: "toolbar") }
                .foregroundStyle(HazelTheme.Colors.fg3.color)
        }
        .padding(.horizontal, header.paddingX ?? 0)
        .frame(minHeight: header.minHeight)
        .overlay(alignment: .bottom) {
            if let divider = header.divider { Rectangle().fill(divider.color).frame(height: 1) }
        }
    }

    /// The back part: a 32pt square whose chevron bleeds into the header's padding.
    private func backFace(pressed: Bool) -> some View {
        // A recipe's interaction states are the root's; the web draws the back button's own in CSS.
        let style = HazelTheme.Recipes.screen.style(part: "back", sizeClass: sizeClass)
        let active = pressed || hovering
        let shape = RoundedRectangle(cornerRadius: style.radius ?? 0, style: .continuous)
        return StructureIcon.image("chevron-right")
            .resizable()
            .scaledToFit()
            .scaleEffect(x: -1)
            .padding(style.paddingX ?? 0)
            .hzSize(style)
            .foregroundStyle(active ? HazelTheme.Colors.fg.color : style.color?.color ?? Color.primary)
            .background(shape.fill(active ? HazelTheme.Colors.wash.color : .clear))
            .contentShape(shape)
            .padding(.leading, -(style.bleedX ?? 0))
    }
}

/// The content column. It scrolls unless it holds its own scroller (`list`, `scroll`), and hands
/// its scroll view to rows for `item.scrollTo`. The `floatingAction` slot floats over its end corner.
private struct ScreenContent: View {
    let tree: Tree
    let node: Node
    let sizeClass: HazelTheme.SizeClass

    /// The floating composer's height, which the chat list under it insets its bottom by.
    @State private var composerHeight: CGFloat = 0
    /// The software keyboard is up: the floating composer keeps a gap above it. App-wide, so a
    /// screen that appears with the keyboard already up knows it.
    private var keyboardUp: Bool { KeyboardState.shared.isUp }

    var body: some View {
        let style = HazelTheme.Recipes.screen.style(part: "content", sizeClass: sizeClass)
        // `fill`: the content has the whole height and scrolls itself.
        let fills = node[prop: "fill"]?.bool == true
        let content = tree.content(of: node)
        let scrolls = fills || content.contains { $0.tag == "hz:list" || $0.tag == "hz:scroll" }
        // A chat (a filled screen ending in its composer): the list takes the whole height and the
        // composer floats over its bottom edge in Liquid Glass, the rows scrolling on under it.
        let composer = fills && content.count > 1 ? content.last.flatMap { last in
            Self.holdsComposer(last, in: tree) ? last : nil
        } : nil
        // As the web's sticky slot after the last row: 16pt, the 56pt action, then the content's padding.
        let floating = tree.slot("floatingAction", of: node) != nil
        let reserve = floating ? (HazelTheme.space["4"] ?? 0) + (HazelTheme.space["14"] ?? 0) : 0
        let column = VStack(alignment: .leading, spacing: 0) {
            ScreenChildren(tree: tree, node: node, except: composer?.id)
        }
            .padding(.vertical, fills ? 0 : style.paddingY ?? 0)
            .padding(.bottom, reserve)
            .frame(maxWidth: .infinity, alignment: .topLeading)
        Group {
            if scrolls {
                column.frame(maxHeight: .infinity, alignment: .top)
                    .environment(\.hzListBottomInset, composer == nil ? 0 : composerHeight)
                    .overlay(alignment: .bottom) {
                        if let composer {
                            // Closer to the edges than the rows (8pt), 8pt clear of the keyboard, and
                            // without it 8pt into the home indicator's inset (the full inset reads as a gap).
                            let lift = HazelTheme.space["2"] ?? 0
                            NodeView(tree: tree, node: composer)
                                .padding(.horizontal, ScreenChildren.bleeds(composer) ? 0 : lift)
                                .padding(.bottom, keyboardUp ? lift : -lift)
                                .environment(\.hzFloatingComposer, true)
                                .onGeometryChange(for: CGFloat.self, of: \.size.height) { composerHeight = $0 }
                        }
                    }
                    .environment(\.hzScreenFills, fills)
            } else {
                ScrollViewReader { proxy in
                    ScrollView { column }.environment(\.hzScrollProxy, proxy)
                }
            }
        }
        .overlay(alignment: .bottomTrailing) {
            FloatingAction(tree: tree, node: node).padding(.bottom, style.paddingY ?? 0)
        }
    }

    /// Whether `node` is, or holds, a `composer`.
    static func holdsComposer(_ node: Node, in tree: Tree) -> Bool {
        node.tag == "hz:composer" || tree.content(of: node).contains { holdsComposer($0, in: tree) }
    }
}

/// The screen's children inside its margins (`screen-margins`): 16pt each side, except rows and
/// containers that run edge to edge (sections, items, lists, the people strip) or inset themselves
/// (a stack or scroll with an `inset`).
private struct ScreenChildren: View {
    let tree: Tree
    let node: Node
    /// A child drawn elsewhere (a chat's floating composer).
    var except: NodeId? = nil

    static let fullBleed: Set<String> = [
        "hz:section", "hz:item", "hz:list", "hz:listDivider", "hz:scroll", "hz:peopleStrip", "hz:divider", "hz:ext",
    ]

    static func bleeds(_ child: Node) -> Bool {
        fullBleed.contains(child.tag) || (child[prop: "inset"]?.string).map { $0 != "none" } == true
    }

    var body: some View {
        let _ = RenderCounter.recordList(node.id)
        let margin = HazelTheme.space["4"] ?? 0
        ForEach(node.children, id: \.self) { id in
            if id != except, let child = tree.node(id), child.tag != "hz:slot" {
                NodeView(tree: tree, node: child)
                    .padding(.horizontal, Self.bleeds(child) ? 0 : margin)
            }
        }
    }
}

/// `floatingAction`: today's DMs compose, a 56pt primary disc with the `lg` shadow around the slot's
/// button, 16pt in from the content's end corner. Not Liquid Glass yet: `layer.render` snapshots draw
/// a glass view black, so the web's disc stands in until the harness captures glass.
private struct FloatingAction: View {
    let tree: Tree
    let node: Node

    var body: some View {
        if let slot = tree.slot("floatingAction", of: node) {
            let side = HazelTheme.space["14"] ?? 0
            let disc = HazelTheme.Style(background: HazelTheme.Colors.primary, radius: side / 2, shadow: "lg")
            HStack(spacing: 0) { ChildrenView(tree: tree, node: slot) }
                .frame(width: side, height: side)
                .background(Circle().fill(HazelTheme.Colors.primary.color))
                .hzShadow(disc)
                .padding(.trailing, HazelTheme.space["4"] ?? 0)
        }
    }
}

/// Whether the keyboard covers the bottom of the screen, from its frame as each change reports it
/// (`keyboardWillChangeFrame`, which also fires for a keyboard already up when a screen appears,
/// a hardware keyboard's shortcut bar, or a rotation), rather than only from show and hide.
@MainActor
@Observable
public final class KeyboardState {
    static let shared = KeyboardState()

    /// Starts observing the keyboard. The app calls this at launch, before any screen can bring the
    /// keyboard up, so no change goes unseen (the observers only hear changes, not the keyboard
    /// already on screen when they are added).
    public static func start() { _ = shared }

    private(set) var isUp = false
    @ObservationIgnored private var observers: [any NSObjectProtocol] = []

    private init() {
        let center = NotificationCenter.default
        for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { note in
                let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
                let screen = SendableBox(note.object as? UIScreen)
                MainActor.assumeIsolated { KeyboardState.shared.update(frame: frame, screen: screen.value?.bounds) }
            })
        }
        observers.append(center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { KeyboardState.shared.isUp = false }
        })
    }

    private func update(frame: CGRect?, screen: CGRect?) {
        guard let frame else { return }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let bounds = screen ?? scenes.first?.screen.bounds else { return }
        let up = frame.height > 0 && frame.minY < bounds.maxY
        if up != isUp { isUp = up }
    }
}
