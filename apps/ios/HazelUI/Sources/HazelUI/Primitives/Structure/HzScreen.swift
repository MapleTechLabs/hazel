import SwiftUI

// Owned by lane S4. `ts:screen`: a title bar over its content, a back button (`back` raises `back`)
// and a `toolbar` slot at the bar's end, `barLeading` at its start. Inside `navigation` or `splitView`
// the bar is the system one, each slot one of its (glass) items.
// Phase 4: `subtitle` under the title, `meta` badges after it, `crumbs` over it (the plain bar only:
// in a stack the back button is the trail). `centered` (an auth card, an invitation) has no bar title:
// its heading opens the content, the `leading` mark over a display title and the subtitle, as the
// web's card; the `aside` brand appears above the single-column card.
// Phase 5 (`p5-adaptive`, `p5-large-title`): `compactBack` shows the back button only at the compact
// size class (where screens stack); at the compact size class `inlineCrumbs` drops the crumbs and
// `titleIcon` is not drawn (at the regular one the crumbs lead the title on its line, the icon before
// it). `largeTitle` is the system's large title under a navigation bar, which shrinks as content scrolls.
struct HzScreen: View {
    let tree: Tree
    let node: Node

    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.hzNavigationBar) private var navigationBar
    @Environment(\.hzStackRoot) private var stackRoot

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
        // `surface` picks the ground and the bar: `sidebar`, a phone tab's `page`, `detail`, `panel`.
        let root = HazelControlStyles.screen.style(options: node.screenOptions, sizeClass: sizeClass)
        let title = node[prop: "title"]?.string ?? ""
        let centered = node[prop: "surface"]?.string == "centered"
        if navigationBar {
            // A lead the size class hides (`compactOnly` on a wide screen) leaves the bar to the title.
            let lead = tree.slot("barLeading", of: node).flatMap { slot in
                tree.content(of: slot).allSatisfy { $0.adaptiveHidden(sizeClass) } ? nil : slot
            }
            // A tab's own page names itself at the bar's start (Slack's), unless its start is taken.
            // A centred screen's heading is in its content, so its bar shows none.
            // `Apple.NavigationTitle` (`packages/ui/src/vocabulary/apple.ts`).
            let asked = node[prop: "annotations"]?.object?["apple.navigationTitle"]?.string
            let large = node[prop: "largeTitle"]?.bool == true || asked == "large"
            let titleMode: NavigationBarItem.TitleDisplayMode = centered ? .inline
                : (large ? .large : .inline)
            let leadingTitle = asked == nil && stackRoot && !title.isEmpty
                && lead == nil && !centered && !large
            let titleStyle = HazelControlStyles.screen.style(part: "title", options: ["surface": "page"], sizeClass: sizeClass)
            // The system bar keeps the swipe back; its back button belongs to the stack (`pop`).
            // A screen with no content (a page's header, drawn over its own content) only sets the bar
            // and its heading (the subtitle, `meta`: a customer channel's card): no height beyond it.
            Group {
                // A floating action is the content's (its overlay): such a screen keeps it.
                if tree.content(of: node).isEmpty, tree.slot("floatingAction", of: node) == nil {
                    VStack(spacing: 0) {
                        Color.clear.frame(height: 0)
                        ScreenHeading(tree: tree, node: node, sizeClass: sizeClass, kind: centered ? .card : .lines)
                    }
                } else {
                    ScreenContent(tree: tree, node: node, sizeClass: sizeClass, heading: centered ? .card : .lines)
                }
            }
                // A screen inside this one (a framed page's own) is not the stack's root.
                .environment(\.hzStackRoot, false)
                .background(root.background?.color ?? .clear)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(titleMode)
                // `compactBack` alone: the stack's back button only at the compact size class, as the
                // header's; an explicit `back` keeps it at every size.
                .navigationBarBackButtonHidden(
                    node[prop: "compactBack"]?.bool == true && node[prop: "back"]?.bool != true
                        && sizeClass != .compact)
                // The web's header: the screen's own fill under the bar, not glass.
                .toolbarBackground(root.background?.color ?? .clear, for: .navigationBar)
                // Over a large title the system shows the bar's fill once the content scrolls under it.
                .toolbarBackground(asked == "large" ? .automatic : .visible, for: .navigationBar)
                // The start's own title (a bubble, the root's name) replaces the centred one, and a
                // centred screen's heading is its content's.
                .toolbar(removing: leadingTitle || lead != nil || centered ? .title : nil)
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
                    // A `ToolbarItem` draws one view: the leading slot's children go in one row (the
                    // recipe's toolbar gap), or all but the first would be dropped. At its natural
                    // width: a bar item is offered none of its own (a row would collapse).
                    if let lead {
                        ToolbarItem(placement: .topBarLeading) {
                            BarRow(tree: tree, slot: lead, sizeClass: sizeClass)
                        }
                    }
                    if let tools = tree.slot("toolbar", of: node), !tools.children.isEmpty {
                        // Each tool its own bar item, laid out (and shared out) by the system.
                        ToolbarItemGroup(placement: .topBarTrailing) {
                            ChildrenView(tree: tree, node: tools).tint(.primary).environment(\.hzBarItem, true)
                        }
                    }
                }
        } else {
            VStack(alignment: .leading, spacing: 0) {
                // A centred screen's heading is its content's; a back button still gets its bar.
                // `compactBack` alone asks for one, only where screens stack (the compact size class).
                // An explicit `back` shows at every size.
                let compactBack = node[prop: "compactBack"]?.bool == true
                let back = node[prop: "back"]?.bool == true || (compactBack && sizeClass == .compact)
                let large = HazelControlStyles.screen.style(
                    part: "largeTitle", options: node.screenOptions, flags: node.flag("largeTitle") ? ["largeTitle"] : [],
                    sizeClass: sizeClass)
                let detachedTitle = !centered && large.hidden == false && !title.isEmpty
                if !centered || back {
                    ScreenHeader(tree: tree, node: node, title: centered || detachedTitle ? "" : title,
                                 back: back, sizeClass: sizeClass)
                }
                if detachedTitle {
                    Text(title).hzText(large, sizeClass).lineLimit(1)
                        .hzInset(large)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityAddTraits(.isHeader)
                }
                ScreenContent(tree: tree, node: node, sizeClass: sizeClass, heading: centered ? .card : .none)
            }
            .background(root.background?.color ?? .clear)
        }
    }
}

/// A navigation bar slot's children as one bar item: a row at its natural width, in the web's ink.
private struct BarRow: View {
    let tree: Tree
    let slot: Node
    let sizeClass: TesseraTheme.SizeClass

    var body: some View {
        let toolbar = HazelControlStyles.screen.style(part: "toolbar", sizeClass: sizeClass)
        HStack(spacing: toolbar.gap ?? 0) { ChildrenView(tree: tree, node: slot) }
            .tint(.primary)
            .fixedSize(horizontal: true, vertical: false)
            .environment(\.hzBarItem, true)
            .environment(\.hzInRow, true)
    }
}

/// The web's title bar: back button, the `barLeading` slot, title, toolbar slot, over a hairline.
private struct ScreenHeader: View {
    let tree: Tree
    let node: Node
    let title: String
    let back: Bool
    let sizeClass: TesseraTheme.SizeClass

    @State private var hovering = false

    var body: some View {
        let recipe = HazelControlStyles.screen
        let options = node.screenOptions
        let header = recipe.style(part: "header", options: options, sizeClass: sizeClass)
        let titleStyle = recipe.style(part: "title", options: options, sizeClass: sizeClass)
        let toolbar = recipe.style(part: "toolbar", options: options, sizeClass: sizeClass)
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
            // Crumbs over the title (`inlineCrumbs`: before it, on its line; none on compact), `meta`
            // after it, the subtitle under it.
            let inline = node[prop: "inlineCrumbs"]?.bool == true
            let titleIcon = sizeClass == .regular ? node[prop: "titleIcon"]?.string : nil
            VStack(alignment: .leading, spacing: 0) {
                if !inline { ScreenCrumbs(tree: tree, node: node, sizeClass: sizeClass) }
                HStack(spacing: recipe.style(part: "meta", options: options, sizeClass: sizeClass).gap ?? 0) {
                    if inline, sizeClass == .regular {
                        ScreenCrumbs(tree: tree, node: node, sizeClass: sizeClass, leadsTitle: true).fixedSize()
                    }
                    if let titleIcon {
                        StructureIcon.image(titleIcon).resizable().scaledToFit()
                            .frame(width: TesseraTheme.space("4"), height: TesseraTheme.space("4"))
                            .foregroundStyle(titleStyle.color?.color ?? Color.primary)
                            .accessibilityHidden(true)
                    }
                    Text(title)
                        .lineLimit(1)
                        .hzText(titleStyle, sizeClass)
                        .opacity(titleStyle.opacity ?? 1)
                        .accessibilityAddTraits(.isHeader)
                    ScreenMeta(tree: tree, node: node, sizeClass: sizeClass)
                }
                if let subtitle = node[prop: "subtitle"]?.string, !subtitle.isEmpty {
                    let style = recipe.style(part: "subtitle", options: options, sizeClass: sizeClass)
                    Text(subtitle).lineLimit(1).hzText(style, sizeClass)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: toolbar.gap ?? 0) { SlotView(tree: tree, node: node, name: "toolbar") }
                .foregroundStyle(TesseraTheme.resolvedColor(TesseraTheme.Colors.fg_3).color)
        }
        .padding(.horizontal, header.paddingX ?? 0)
        // Inside the minimum height, as the web's border box: a one-line bar stays `minHeight` tall.
        .padding(.vertical, header.paddingY ?? 0)
        .frame(minHeight: header.minHeight?.pointsValue)
        .overlay(alignment: .bottom) {
            if let divider = header.divider { Rectangle().fill(divider.color).frame(height: 1) }
        }
    }

    /// The back part: a 32pt square whose chevron bleeds into the header's padding; a `detail`
    /// page's is an arrow in a 40pt square.
    private func backFace(pressed: Bool) -> some View {
        // A recipe's interaction states are the root's; the web draws the back button's own in CSS.
        let style = HazelControlStyles.screen.style(part: "back", options: node.screenOptions, sizeClass: sizeClass)
        let active = pressed || hovering
        let shape = RoundedRectangle(cornerRadius: style.radius ?? 0, style: .continuous)
        let arrow = node.screenOptions["surface"] == "detail"
        return StructureIcon.image(arrow ? "arrow-left" : "chevron-right")
            .resizable()
            .scaledToFit()
            .scaleEffect(x: arrow ? 1 : -1)
            .padding(style.paddingX ?? 0)
            .hzSize(style)
            .foregroundStyle(active ? TesseraTheme.resolvedColor(TesseraTheme.Colors.fg).color : style.color?.color ?? Color.primary)
            .background(shape.fill(active ? TesseraTheme.resolvedColor(TesseraTheme.Colors.wash).color : .clear))
            .hzHitTarget()
            .padding(.leading, -(style.bleedX ?? 0))
    }
}

/// The content column. It scrolls unless it holds its own scroller (`list`, `scroll`), and hands
/// its scroll view to rows for `item.scrollTo`. The `floatingAction` slot floats over its end corner.
private struct ScreenContent: View {
    let tree: Tree
    let node: Node
    let sizeClass: TesseraTheme.SizeClass
    /// The heading the content opens with: none (the plain bar has it), the subtitle and `meta` under
    /// the system bar's title, or a centred screen's card heading.
    var heading: ScreenHeading.Kind = .none

    /// The floating composer's height, which the chat list under it insets its bottom by.
    @State private var composerHeight: CGFloat = 0
    /// The software keyboard is up: the floating composer keeps a gap above it. App-wide, so a
    /// screen that appears with the keyboard already up knows it.
    private var keyboardUp: Bool { KeyboardState.shared.isUp }

    var body: some View {
        let options = node.screenOptions
        let style = HazelControlStyles.screen.style(part: "content", options: options, sizeClass: sizeClass)
        let root = HazelControlStyles.screen.style(options: options, sizeClass: sizeClass)
        // `fill`: the content has the whole height and scrolls itself.
        let fills = node[prop: "fill"]?.bool == true
        let content = tree.content(of: node)
        let scrolls = fills || content.contains { $0.tag == "ts:list" || $0.tag == "ts:scroll" }
        // A chat (a filled screen ending in its composer): the list takes the whole height and the
        // composer floats over its bottom edge in Liquid Glass, the rows scrolling on under it.
        let composer = fills && content.count > 1 ? content.last.flatMap { last in
            Self.holdsComposer(last, in: tree) ? last : nil
        } : nil
        // As the web's sticky slot after the last row: 16pt, the 56pt action, then the content's padding.
        let floating = tree.slot("floatingAction", of: node) != nil
        let reserve = floating ? TesseraTheme.space("4") + TesseraTheme.space("14") : 0
        // A centred screen pads itself (the card's page: 24pt, 48pt wide) and its rows run in that.
        let centered = heading == .card
        let column = VStack(alignment: .leading, spacing: 0) {
            if centered, let aside = tree.slot("aside", of: node), !aside.children.isEmpty {
                // In the single-column layout the brand sits above the card. Let
                // a larger accessibility size request more than the default 64pt.
                ChildrenView(tree: tree, node: aside)
                    .frame(minHeight: TesseraTheme.space("16"), alignment: .topLeading)
            }
            VStack(alignment: .leading, spacing: 0) {
                ScreenHeading(tree: tree, node: node, sizeClass: sizeClass, kind: heading)
                ScreenChildren(tree: tree, node: node, margin: centered ? 0 : nil, except: composer?.id)
            }
            .frame(maxWidth: centered ? (node.flag("flow") ? 480 : 384) : nil, alignment: .leading)
            .frame(maxWidth: centered ? .infinity : nil)
        }
            .padding(.horizontal, centered ? root.paddingX ?? 0 : 0)
            .padding(.vertical, centered ? root.paddingY ?? 0 : 0)
            .padding(.vertical, fills ? 0 : style.paddingY ?? 0)
            .padding(.bottom, reserve)
            // The screen's width, whatever a row inside asks for (`hzFillWidth`).
            .frame(minWidth: 0, maxWidth: .infinity, alignment: centered ? .top : .topLeading)
        Group {
            if scrolls {
                column.frame(maxHeight: .infinity, alignment: .top)
                    .environment(\.hzListBottomInset, composer == nil ? 0 : composerHeight)
                    .overlay(alignment: .bottom) {
                        if let composer {
                            // Closer to the edges than the rows (8pt), 8pt clear of the keyboard, and
                            // without it 8pt into the home indicator's inset (the full inset reads as a gap).
                            let lift = TesseraTheme.space("2")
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
                    // Dragging the page down takes the keyboard with it, as a system form does.
                    ScrollView { column }.scrollDismissesKeyboard(.interactively).environment(\.hzScrollProxy, proxy)
                }
            }
        }
        .overlay(alignment: .bottomTrailing) {
            // The web's sticky `bottom: space-4`, the same on every surface (the reserve above clears it):
            // a `page` has no content padding of its own to lift it by.
            FloatingAction(tree: tree, node: node).padding(.bottom, TesseraTheme.space("4"))
        }
    }

    /// Whether `node` is, or holds, a `composer`.
    static func holdsComposer(_ node: Node, in tree: Tree) -> Bool {
        node.tag == "ts:composer" || tree.content(of: node).contains { holdsComposer($0, in: tree) }
    }
}

/// The screen's children inside its margins (`screen-margins`): 16pt each side, except rows and
/// containers that run edge to edge (sections, items, lists, the people strip) or inset themselves
/// (a stack or scroll with an `inset`).
private struct ScreenChildren: View {
    let tree: Tree
    let node: Node
    /// The side margin of a child that does not bleed; nil is the screen's (`screen-margins`).
    var margin: CGFloat? = nil
    /// A child drawn elsewhere (a chat's floating composer).
    var except: NodeId? = nil

    static let fullBleed: Set<String> = [
        "ts:section", "ts:item", "ts:list", "ts:listDivider", "ts:scroll", "ts:peopleStrip", "ts:divider", "ts:ext",
    ]

    static func bleeds(_ child: Node) -> Bool {
        fullBleed.contains(child.tag) || (child[prop: "inset"]?.string).map { $0 != "none" } == true
    }

    var body: some View {
        let _ = RenderCounter.recordList(node.id)
        let margin = margin ?? TesseraTheme.space("4")
        ForEach(node.children, id: \.self) { id in
            if id != except, let child = tree.node(id), child.tag != "ts:slot" {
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
            let side = TesseraTheme.space("14")
            // A circle at every radius preset: the radius is set, not taken from a token.
            let disc = { var disc = HazelStyle(background: .token(TesseraTheme.Colors.primary), shadow: "lg"); disc.radius = side / 2; return disc }()
            HStack(spacing: 0) { ChildrenView(tree: tree, node: slot) }
                .frame(width: side, height: side)
                .background(Circle().fill(TesseraTheme.resolvedColor(TesseraTheme.Colors.primary).color))
                .hzShadow(disc)
                .padding(.trailing, TesseraTheme.space("4"))
        }
    }
}

/// What the content opens with, beyond the bar: a centred screen's card heading (the `leading` mark,
/// the display title, the subtitle), or under a system bar the subtitle and `meta` its title has no
/// room for. Nothing when there is nothing to show.
struct ScreenHeading: View {
    enum Kind { case none, lines, card }

    let tree: Tree
    let node: Node
    let sizeClass: TesseraTheme.SizeClass
    let kind: Kind

    var body: some View {
        let recipe = HazelControlStyles.screen
        let subtitle = node[prop: "subtitle"]?.string.flatMap { $0.isEmpty ? nil : $0 }
        let meta = tree.slot("meta", of: node).flatMap { $0.children.isEmpty ? nil : $0 }
        switch kind {
        case .none:
            EmptyView()
        case .card:
            let options = ["surface": "centered"]
            let header = recipe.style(part: "header", options: options, sizeClass: sizeClass)
            let title = node[prop: "title"]?.string ?? ""
            let leading = tree.slot("leading", of: node).flatMap { $0.children.isEmpty ? nil : $0 }
            if !title.isEmpty || subtitle != nil || leading != nil {
                VStack(alignment: .leading, spacing: 0) {
                    if let leading {
                        ChildrenView(tree: tree, node: leading)
                            .padding(.bottom, recipe.style(part: "leading", options: options, sizeClass: sizeClass).marginBottom ?? 0)
                    }
                    if !title.isEmpty {
                        let style = recipe.style(part: "title", options: options, sizeClass: sizeClass)
                        Text(title).hzText(style, sizeClass).accessibilityAddTraits(.isHeader)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if let subtitle {
                        Text(subtitle).hzText(recipe.style(part: "subtitle", options: options, sizeClass: sizeClass), sizeClass)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.top, title.isEmpty ? 0 : TesseraTheme.space("2"))
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, header.marginBottom ?? 0)
            }
        case .lines:
            if subtitle != nil || meta != nil {
                let style = recipe.style(part: "subtitle", options: node.screenOptions, sizeClass: sizeClass)
                HStack(spacing: recipe.style(part: "meta", options: node.screenOptions, sizeClass: sizeClass).gap ?? 0) {
                    if let subtitle { Text(subtitle).lineLimit(2).hzText(style, sizeClass) }
                    ScreenMeta(tree: tree, node: node, sizeClass: sizeClass)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, TesseraTheme.space("4"))
                .padding(.vertical, TesseraTheme.space("2"))
            }
        }
    }
}

extension Node {
    /// The screen recipe's options this node sets: its `surface` (unset is the recipe's `sidebar`).
    fileprivate var screenOptions: [String: String] { options(["surface"]) }
}

/// The `meta` slot's badges, after the title.
private struct ScreenMeta: View {
    let tree: Tree
    let node: Node
    let sizeClass: TesseraTheme.SizeClass

    var body: some View {
        if let meta = tree.slot("meta", of: node), !meta.children.isEmpty {
            HStack(spacing: HazelControlStyles.screen.style(part: "meta", sizeClass: sizeClass).gap ?? 0) {
                ChildrenView(tree: tree, node: meta)
            }
            .fixedSize()
            .environment(\.hzInRow, true)
        }
    }
}

/// `crumbs` over the title: each a button that raises `crumb` with its index, the last the current
/// page's (plain text), chevrons between.
private struct ScreenCrumbs: View {
    let tree: Tree
    let node: Node
    let sizeClass: TesseraTheme.SizeClass
    /// `inlineCrumbs`: every crumb a button and a chevron after the last, the title following on the line.
    var leadsTitle = false

    var body: some View {
        let crumbs = (node[prop: "crumbs"]?.array ?? []).compactMap { $0.object?["label"]?.string }
        if !crumbs.isEmpty {
            let recipe = HazelControlStyles.screen
            let row = recipe.style(part: "crumbs", sizeClass: sizeClass)
            let separator = recipe.style(part: "crumbSeparator", sizeClass: sizeClass)
            HStack(spacing: row.gap ?? 0) {
                ForEach(Array(crumbs.enumerated()), id: \.offset) { index, label in
                    if index > 0 {
                        StructureIcon.image("chevron-right").resizable().scaledToFit().hzSize(separator)
                            .foregroundStyle(row.color?.color ?? Color.secondary)
                            .accessibilityHidden(true)
                    }
                    if index == crumbs.count - 1, !leadsTitle {
                        Text(label).lineLimit(1).font(row.font(sizeClass).weight(.medium))
                            .foregroundStyle(TesseraTheme.resolvedColor(TesseraTheme.Colors.fg).color)
                    } else {
                        Button {
                            _ = tree.fire(node.id, "crumb", .object(["index": .number(Double(index))]))
                        } label: {
                            Text(label).lineLimit(1).hzText(row, sizeClass)
                        }
                        .buttonStyle(.plain)
                    }
                }
                if leadsTitle {
                    StructureIcon.image("chevron-right").resizable().scaledToFit().hzSize(separator)
                        .foregroundStyle(row.color?.color ?? Color.secondary)
                        .accessibilityHidden(true)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Breadcrumb")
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
