import SwiftUI
import UIKit

// Lane S4's shared pieces: a press-aware button style, the scroll proxy a screen hands its rows, and
// the icons the structure views draw themselves (chevrons, tab icons).

/// A button whose look is drawn from its pressed state, so a recipe's `pressed` layer applies.
struct PressStyle<Content: View>: ButtonStyle {
    let content: (_ pressed: Bool) -> Content

    func makeBody(configuration: Configuration) -> some View { content(configuration.isPressed) }
}

extension EnvironmentValues {
    /// The scroll view a screen lays its content in, for `item.scrollTo`.
    @Entry var hzScrollProxy: ScrollViewProxy? = nil
    /// Set inside `navigation` and `splitView`: a screen there uses the system navigation bar.
    @Entry var hzNavigationBar: Bool = false
    /// Set inside `navigation`: a compact `splitView` pushes its detail on this stack.
    @Entry var hzDetailPush: DetailPush? = nil
    /// Set inside one of the system bar's items (a screen's `barLeading` or `toolbar`): a popover
    /// anchored there is the item's own button, so it takes the whole glass capsule's taps and its
    /// card grows out of the capsule.
    @Entry var hzBarItem: Bool = false
    /// Set on a navigation stack's root screen (a tab's own page): its title sits at the bar's start.
    @Entry var hzStackRoot: Bool = false
    /// Inside a `screen` whose `content` is `fill`: content runs edge to edge, without its margins.
    @Entry var hzScreenFills: Bool = false
    /// Set on a composer that floats over its chat (a filled screen's last child): it draws as Liquid Glass.
    @Entry var hzFloatingComposer: Bool = false
    /// The height floating over a chat list's bottom edge (the composer): its newest row clears it.
    @Entry var hzListBottomInset: CGFloat = 0
    /// Set on a collapsible section's header actions: today's round, muted "+" (`sectionPlusButton`).
    @Entry var hzRoundAction: Bool = false
    /// Set on every section header action: its icon takes the action recipe's size.
    @Entry var hzSectionAction: Bool = false
}

extension View {
    /// A full-screen container (`navigation`, `tabBar`, `splitView`) is ideally the screen's height.
    /// It shows only where a host lets content size itself (snapshots, a fitting sheet).
    func hzScreenIdealHeight() -> some View {
        // A test runner may have no window scene; the main screen still has the device's size.
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        return frame(idealHeight: (scene?.screen ?? UIScreen.main).bounds.height)
    }
}

/// The recipe's interaction states for a press and a pointer hover.
func interactionStates(pressed: Bool, hovering: Bool) -> Set<TesseraTheme.State> {
    var states: Set<TesseraTheme.State> = []
    if pressed { states.insert(.pressed) }
    if hovering { states.insert(.hover) }
    return states
}

/// The icons a structure view draws itself (not an `ts:icon` node), from S1's catalog (`native-icon-image`):
/// at the icon grid's own size, so system bars and menus size it as they size a symbol.
enum StructureIcon {
    static func image(_ name: String) -> Image {
        guard let image = HazelIcons.uiImage(name) else { return Image(uiImage: UIImage()) }
        return Image(uiImage: image).renderingMode(HazelIcons.isTemplate(image) ? .template : .original)
    }
}

/// A `navigation`'s door for a compact `splitView` inside it: the split view's detail is one more
/// screen on the stack's own path (a separate `isPresented` push would make the system pop the
/// screen under it too). `owner` is the split view; `detail` its detail's node, or nil when it closed.
/// `opened` says a detail opened that is not pushed (shown inline at the regular width): its place
/// on the stack is the screens pushed now, kept for when a compact width pushes it.
struct DetailPush {
    let set: (_ owner: NodeId, _ detail: NodeId?) -> Void
    var opened: (_ owner: NodeId) -> Void = { _ in }
}
