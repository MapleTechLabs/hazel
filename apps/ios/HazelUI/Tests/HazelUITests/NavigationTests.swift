import SwiftUI
import UIKit
import XCTest
@testable import HazelUI

/// Lane S4: `ts:navigation` keeps its children (the route) and the `NavigationStack` in sync both
/// ways. A push from the Model shows natively; a native pop raises `pop` so the Model can follow.
@MainActor
final class NavigationTests: XCTestCase {
    private var window: UIWindow?

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
    }

    func testRouteChange() {
        XCTAssertEqual(NavigationRoute.path(of: [1, 2, 3]), [2, 3])
        XCTAssertEqual(NavigationRoute.change(route: [1, 2, 3], path: [2, 3]), .none)
        XCTAssertEqual(NavigationRoute.change(route: [1, 2, 3], path: [2]), .pop(depth: 1))
        XCTAssertEqual(NavigationRoute.change(route: [1, 2, 3], path: []), .pop(depth: 2))
        XCTAssertEqual(NavigationRoute.change(route: [1, 2], path: [2, 9]), .resync)
        XCTAssertEqual(NavigationRoute.change(route: [1, 2, 3], path: [3]), .resync)
        // A split view's detail goes over the screens pushed when it opened, under later ones.
        XCTAssertEqual(NavigationRoute.path(of: [1, 2, 3], detail: nil), [2, 3])
        XCTAssertEqual(NavigationRoute.path(of: [1, 2, 3], detail: (9, 2)), [2, 3, 9])
        XCTAssertEqual(NavigationRoute.path(of: [1, 2, 3], detail: (9, 0)), [9, 2, 3])
        XCTAssertEqual(NavigationRoute.path(of: [1], detail: (9, 2)), [9])
    }

    /// Ids: 1 navigation, 2 root screen, 3 its text; 10 the pushed screen, 11 its text.
    private func mount(handlesPop: Bool) -> Data {
        var ops = [
            #"["create",1,"ts:navigation"]"#,
            #"["create",2,"ts:screen"]"#, #"["props",2,{"title":"Channels"}]"#,
            #"["create",3,"ts:text"]"#, #"["text",3,"root"]"#, #"["insert",2,3,null]"#,
            #"["insert",1,2,null]"#, #"["insert",0,1,null]"#,
        ]
        if handlesPop { ops.insert(#"["events",1,["pop"]]"#, at: 1) }
        return Fixture.batch(seq: 1, ops: ops)
    }

    private let push = Fixture.batch(seq: 2, ops: [
        #"["create",10,"ts:screen"]"#, #"["props",10,{"title":"general","back":true}]"#,
        #"["create",11,"ts:text"]"#, #"["text",11,"pushed"]"#, #"["insert",10,11,null]"#,
        #"["insert",1,10,null]"#,
    ])

    private func host(_ tree: Tree, sizeClass: SizeClassBox? = nil) async -> UIViewController {
        let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow()
        window.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        let controller = UIHostingController(rootView: SizedTree(tree: tree, sizeClass: sizeClass))
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        await settle(controller)
        return controller
    }

    private func settle(_ controller: UIViewController, rounds: Int = 6) async {
        for _ in 0..<rounds {
            controller.view.setNeedsLayout()
            controller.view.layoutIfNeeded()
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    /// The `UINavigationController` SwiftUI hosts the stack in.
    private func stack(in controller: UIViewController) -> UINavigationController? {
        if let nav = controller as? UINavigationController { return nav }
        for child in controller.children { if let nav = stack(in: child) { return nav } }
        return nil
    }

    private func pops(_ sent: [Inbound]) -> [JSONValue] {
        sent.compactMap { if case let .fire(1, "pop", payload, _) = $0 { payload } else { nil } }
    }

    private func find<V: UIView>(_ type: V.Type, in view: UIView) -> V? {
        if let match = view as? V { return match }
        for child in view.subviews { if let match = find(type, in: child) { return match } }
        return nil
    }

    func testPresentationChoosesNativeOrInPageTabsAndRestoresTheStyleOnRemoval() async throws {
        let tree = Tree()
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 1, ops: [
            #"["create",1,"ts:tabBar"]"#,
            #"["props",1,{"appearance":"page","selected":"dm","tabs":[{"id":"home","label":"Home"},{"id":"dm","label":"DMs"}]}]"#,
            #"["insert",0,1,null]"#,
        ])))
        let controller = await host(tree)
        func assertPageTabs() {
            XCTAssertNil(find(UITabBar.self, in: controller.view))
            XCTAssertNotNil(find(UIScrollView.self, in: controller.view))
        }
        assertPageTabs()

        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 2, ops: [
            #"["props",1,{"annotations":{"tessera.presentation":"system"}}]"#,
        ])))
        await settle(controller)
        let bar = try XCTUnwrap(find(UITabBar.self, in: controller.view))
        XCTAssertEqual(bar.items?.map(\.title), ["Home", "DMs"])
        XCTAssertEqual(bar.selectedItem?.title, "DMs")

        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 3, ops: [
            #"["props",1,{"annotations":{"tessera.presentation":"custom"}}]"#,
        ])))
        await settle(controller)
        assertPageTabs()
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 4, ops: [
            #"["props",1,{"appearance":"app"}]"#,
        ])))
        await settle(controller)
        assertPageTabs()
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 5, ops: [
            #"["props",1,{"annotations":null}]"#,
        ])))
        await settle(controller)
        XCTAssertEqual(find(UITabBar.self, in: controller.view)?.selectedItem?.title, "DMs")
    }

    func testNativeTitleAndSwitchFollowPresentationChangesWithoutSendingEvents() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 1, ops: [
            #"["create",1,"ts:navigation"]"#, #"["create",2,"ts:screen"]"#,
            #"["props",2,{"title":"More","annotations":{"tessera.presentation":"system","apple.navigationTitle":"large","apple.toolbarBackground":"future"}}]"#,
            #"["create",3,"ts:toggle"]"#, #"["events",3,["change"]]"#,
            #"["props",3,{"label":"Sounds","checked":true,"disabled":true,"annotations":{"tessera.presentation":"system"}}]"#,
            #"["insert",2,3,null]"#, #"["insert",1,2,null]"#, #"["insert",0,1,null]"#,
        ])))
        let controller = await host(tree)
        let nav = try XCTUnwrap(stack(in: controller))
        let screen = try XCTUnwrap(tree.node(2))
        XCTAssertEqual(screen.presentation.navigationTitle, .large)
        XCTAssertNil(screen.presentation.toolbarBackground)
        XCTAssertEqual(nav.topViewController?.navigationItem.title, "More")
        let toggle = try XCTUnwrap(tree.node(3))
        let control = try XCTUnwrap(find(UISwitch.self, in: nav.view))
        XCTAssertTrue(control.isOn)
        XCTAssertFalse(control.isEnabled)

        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 2, ops: [
            #"["props",3,{"annotations":{"tessera.presentation":"custom"}}]"#,
        ])))
        await settle(controller)
        XCTAssertNil(find(UISwitch.self, in: nav.view))
        XCTAssertTrue(tree.node(3) === toggle)
        XCTAssertEqual(toggle[prop: "checked"]?.bool, true)

        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 3, ops: [
            #"["props",3,{"checked":false,"disabled":false,"annotations":{"tessera.presentation":"system"}}]"#,
        ])))
        await settle(controller)
        let restored = try XCTUnwrap(find(UISwitch.self, in: nav.view))
        XCTAssertFalse(restored.isOn)
        XCTAssertTrue(restored.isEnabled)
        XCTAssertTrue(sent.isEmpty)
    }

    func testModelPushShowsAndNativePopRaisesPop() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(WireDecoder.decode(mount(handlesPop: true)))
        let controller = await host(tree)
        let nav = try XCTUnwrap(stack(in: controller), "a NavigationStack hosts a UINavigationController")
        XCTAssertEqual(nav.viewControllers.count, 1)

        // Model to native: the Model pushes a screen; the stack shows it.
        try tree.apply(WireDecoder.decode(push))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 2, "a push from the Model shows natively")
        XCTAssertEqual(pops(sent), [])

        // Native to Model: the system back (a swipe or the back button) pops; `pop {depth: 1}` goes out.
        nav.popViewController(animated: false)
        await settle(controller)
        XCTAssertEqual(pops(sent), [["depth": 1]], "a native pop raises pop")
        XCTAssertEqual(nav.viewControllers.count, 1)

        // The Model follows: it removes the screen, and nothing more is raised or pushed.
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 3, ops: [#"["remove",10]"#])))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 1)
        XCTAssertEqual(pops(sent), [["depth": 1]])

        // And a second push still shows.
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 4, ops: [
            #"["create",20,"ts:screen"]"#, #"["props",20,{"title":"design"}]"#, #"["insert",1,20,null]"#,
        ])))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 2)
    }

    func testModelPopShowsWithoutRaisingPop() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(WireDecoder.decode(mount(handlesPop: true)))
        try tree.apply(WireDecoder.decode(push))
        let controller = await host(tree)
        let nav = try XCTUnwrap(stack(in: controller))
        XCTAssertEqual(nav.viewControllers.count, 2, "a route of two mounts pushed")

        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 3, ops: [#"["remove",10]"#])))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 1, "a pop from the Model shows natively")
        XCTAssertEqual(pops(sent), [], "the Model's own pop is not echoed back")
    }

    func testUnhandledNativePopRestoresTheRoute() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(WireDecoder.decode(mount(handlesPop: false)))
        try tree.apply(WireDecoder.decode(push))
        let controller = await host(tree)
        let nav = try XCTUnwrap(stack(in: controller))
        XCTAssertEqual(nav.viewControllers.count, 2)

        nav.popViewController(animated: false)
        await settle(controller)
        XCTAssertEqual(pops(sent), [["depth": 1]])
        XCTAssertEqual(nav.viewControllers.count, 2, "no one handles pop: the stack returns to the route")
    }

    /// Ids: 1 navigation, 2 a split view (its root screen) with 3 its content screen; a detail is a
    /// slot on 2 holding a screen.
    private var splitMount: Data { splitMount(handlesPop: true) }

    private func splitMount(handlesPop: Bool) -> Data {
        var ops = [
            #"["create",1,"ts:navigation"]"#,
            #"["create",2,"ts:splitView"]"#, #"["events",2,["dismissDetail"]]"#,
            #"["create",3,"ts:screen"]"#, #"["props",3,{"title":"general"}]"#,
            #"["create",4,"ts:text"]"#, #"["text",4,"messages"]"#, #"["insert",3,4,null]"#,
            #"["insert",2,3,null]"#, #"["insert",1,2,null]"#, #"["insert",0,1,null]"#,
        ]
        if handlesPop { ops.insert(#"["events",1,["pop"]]"#, at: 1) }
        return Fixture.batch(seq: 1, ops: ops)
    }

    /// The Model pushes the Overview screen (20) over the split view.
    private func pushOverview(seq: Int) -> Data {
        Fixture.batch(seq: seq, ops: [
            #"["create",20,"ts:screen"]"#, #"["props",20,{"title":"Overview"}]"#, #"["insert",1,20,null]"#,
        ])
    }

    /// The title of the screen a controller of the stack shows.
    private func title(_ controller: UIViewController?) -> String? { controller?.navigationItem.title }

    /// The Model opens a detail: slot `slot` on the split view with screen `screen` in it.
    private func openDetail(seq: Int, slot: NodeId, screen: NodeId) -> Data {
        Fixture.batch(seq: seq, ops: [
            #"["create",\#(slot),"ts:slot"]"#, #"["props",\#(slot),{"name":"detail"}]"#,
            #"["create",\#(screen),"ts:screen"]"#, #"["props",\#(screen),{"title":"Thread","back":true}]"#,
            #"["insert",\#(slot),\#(screen),null]"#, #"["insert",2,\#(slot),null]"#,
        ])
    }

    private func dismissals(_ sent: [Inbound]) -> Int {
        sent.filter { if case .fire(2, "dismissDetail", _, _) = $0 { true } else { false } }.count
    }

    func testCompactDetailPushesAndNativePopRaisesDismissDetail() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(WireDecoder.decode(splitMount))
        let controller = await host(tree)
        let nav = try XCTUnwrap(stack(in: controller))
        XCTAssertEqual(nav.viewControllers.count, 1)

        // The Model opens the detail: on a phone it is pushed over the content.
        try tree.apply(WireDecoder.decode(openDetail(seq: 2, slot: 10, screen: 11)))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 2, "a compact split view's detail is pushed")

        // The system back closes the detail: `dismissDetail` on the split view, once, and no `pop`.
        nav.popViewController(animated: false)
        await settle(controller)
        XCTAssertEqual(dismissals(sent), 1, "a native pop of the detail raises dismissDetail")
        XCTAssertEqual(pops(sent), [], "the route's screens are not popped")
        XCTAssertEqual(nav.viewControllers.count, 1)

        // The Model follows: the detail goes, and nothing more is raised or pushed.
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 3, ops: [#"["remove",10]"#])))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 1)
        XCTAssertEqual(dismissals(sent), 1)

        // A detail opened again is pushed again.
        try tree.apply(WireDecoder.decode(openDetail(seq: 4, slot: 12, screen: 13)))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 2, "the next detail is pushed")
        XCTAssertEqual(pops(sent), [])
    }

    /// Overview from a channel's Details: the Model pushes a screen while the detail shows. The new
    /// screen is in front; back from it shows the detail again, and pops only the Model's screen.
    func testModelPushOverACompactDetailGoesOverIt() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(WireDecoder.decode(splitMount))
        let controller = await host(tree)
        let nav = try XCTUnwrap(stack(in: controller))
        try tree.apply(WireDecoder.decode(openDetail(seq: 2, slot: 10, screen: 11)))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 2)
        let detailScreen = nav.topViewController

        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 3, ops: [
            #"["create",20,"ts:screen"]"#, #"["props",20,{"title":"Overview"}]"#, #"["insert",1,20,null]"#,
        ])))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 3, "the Model's screen is pushed")
        XCTAssertFalse(nav.topViewController === detailScreen, "the Model's screen is in front, not the detail")
        XCTAssertTrue(nav.viewControllers[1] === detailScreen, "the detail stays under it")

        nav.popViewController(animated: false)
        await settle(controller)
        XCTAssertEqual(pops(sent), [["depth": 1]], "back pops the Model's screen")
        XCTAssertEqual(dismissals(sent), 0, "and leaves the detail open")
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 4, ops: [#"["remove",20]"#])))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 2)
        XCTAssertTrue(nav.topViewController === detailScreen, "the detail is in front again")
        XCTAssertEqual(dismissals(sent), 0)
    }

    /// A detail pushed at the compact size leaves the stack at the regular one (it shows inline),
    /// without closing the Model's detail; back at the compact size it is pushed once again.
    func testCompactDetailLeavesTheStackAtRegularWidth() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(WireDecoder.decode(splitMount))
        let size = SizeClassBox()
        let controller = await host(tree, sizeClass: size)
        let nav = try XCTUnwrap(stack(in: controller))
        try tree.apply(WireDecoder.decode(openDetail(seq: 2, slot: 10, screen: 11)))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 2)

        size.value = .regular
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 1, "at the regular size the detail is inline, not pushed")
        XCTAssertEqual(dismissals(sent), 0, "the Model's detail stays open")
        XCTAssertEqual(pops(sent), [])

        size.value = .compact
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 2, "back at the compact size it is pushed again")
        XCTAssertEqual(dismissals(sent), 0)
    }

    /// A screen with no content of its own (a page's header over its list) still draws its `meta`
    /// under the bar: a customer channel's card.
    func testContentlessScreenKeepsItsMeta() async throws {
        let tree = Tree()
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 1, ops: [
            #"["create",1,"ts:navigation"]"#,
            #"["create",2,"ts:screen"]"#, #"["props",2,{"title":"general"}]"#,
            #"["create",3,"ts:slot"]"#, #"["props",3,{"name":"meta"}]"#,
            #"["create",4,"ts:text"]"#, #"["text",4,"Acme"]"#, #"["insert",3,4,null]"#,
            #"["insert",2,3,null]"#, #"["insert",1,2,null]"#, #"["insert",0,1,null]"#,
        ])))
        RenderCounter.reset()
        _ = await host(tree)
        XCTAssertGreaterThan(RenderCounter.counts[4] ?? 0, 0, "the meta's card is drawn")
    }

    /// A width round trip (compact, regular, compact) puts the detail back under the Overview pushed
    /// after it, not over it: back still pops Overview, and the detail stays open.
    func testWidthRoundTripKeepsTheDetailUnderALaterScreen() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(WireDecoder.decode(splitMount))
        let size = SizeClassBox()
        let controller = await host(tree, sizeClass: size)
        let nav = try XCTUnwrap(stack(in: controller))
        try tree.apply(WireDecoder.decode(openDetail(seq: 2, slot: 10, screen: 11)))
        await settle(controller)
        try tree.apply(WireDecoder.decode(pushOverview(seq: 3)))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.map(title), ["general", "Thread", "Overview"])

        size.value = .regular
        await settle(controller)
        size.value = .compact
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.map(title), ["general", "Thread", "Overview"], "Overview stays in front")

        nav.popViewController(animated: false)
        await settle(controller)
        XCTAssertEqual(pops(sent), [["depth": 1]])
        XCTAssertEqual(dismissals(sent), 0)
    }

    /// A detail opened inline at the regular width, then Overview pushed, then the compact width: the
    /// detail goes under Overview (where it opened), and back pops Overview, not the detail. The size
    /// class changes as a trait, as an iPad split screen changes it.
    func testDetailOpenedInlineGoesUnderALaterScreenGoingCompact() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(WireDecoder.decode(splitMount))
        // The window's own size class (a trait, as an iPad's split screen changes it).
        let controller = await host(tree)
        let nav = try XCTUnwrap(stack(in: controller))
        controller.traitOverrides.horizontalSizeClass = .regular
        await settle(controller)
        try tree.apply(WireDecoder.decode(openDetail(seq: 2, slot: 10, screen: 11)))
        await settle(controller)
        try tree.apply(WireDecoder.decode(pushOverview(seq: 3)))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.map(title), ["general", "Overview"], "inline: only the Model's screens")

        controller.traitOverrides.horizontalSizeClass = .compact
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.map(title), ["general", "Thread", "Overview"], "Overview stays in front")

        nav.popViewController(animated: false)
        await settle(controller)
        XCTAssertEqual(pops(sent), [["depth": 1]])
        XCTAssertEqual(dismissals(sent), 0)
    }

    /// Back from a screen over the detail that no one handles: the stack returns to the route with
    /// the detail still under it, and the detail is not dismissed.
    func testUnhandledPopOverADetailKeepsTheDetail() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(WireDecoder.decode(splitMount(handlesPop: false)))
        let controller = await host(tree)
        let nav = try XCTUnwrap(stack(in: controller))
        try tree.apply(WireDecoder.decode(openDetail(seq: 2, slot: 10, screen: 11)))
        await settle(controller)
        try tree.apply(WireDecoder.decode(pushOverview(seq: 3)))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 3)

        nav.popViewController(animated: false)
        await settle(controller)
        XCTAssertEqual(pops(sent), [["depth": 1]])
        XCTAssertEqual(nav.viewControllers.map(title), ["general", "Thread", "Overview"], "the route is back")
        XCTAssertEqual(dismissals(sent), 0, "the detail is not dismissed")
    }

    /// A detail of two children (`.detail(a, b)`) pushes both.
    func testCompactDetailOfSeveralChildrenPushesThemAll() async throws {
        let tree = Tree()
        try tree.apply(WireDecoder.decode(splitMount))
        let controller = await host(tree)
        let nav = try XCTUnwrap(stack(in: controller))
        RenderCounter.reset()
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 2, ops: [
            #"["create",10,"ts:slot"]"#, #"["props",10,{"name":"detail"}]"#,
            #"["create",11,"ts:text"]"#, #"["text",11,"first"]"#, #"["insert",10,11,null]"#,
            #"["create",12,"ts:text"]"#, #"["text",12,"second"]"#, #"["insert",10,12,null]"#,
            #"["insert",2,10,null]"#,
        ])))
        await settle(controller)
        XCTAssertEqual(nav.viewControllers.count, 2, "the detail is pushed")
        XCTAssertGreaterThan(RenderCounter.counts[11] ?? 0, 0, "its first child is drawn")
        XCTAssertGreaterThan(RenderCounter.counts[12] ?? 0, 0, "and its second")
    }

    /// A split view with a sidebar (not a sheet) shows its detail itself at the compact size: going
    /// compact pushes nothing on the navigation around it.
    func testSidebarSplitPushesNoDetailGoingCompact() async throws {
        let tree = Tree()
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 1, ops: [
            #"["create",1,"ts:navigation"]"#, #"["events",1,["pop"]]"#,
            #"["create",2,"ts:splitView"]"#, #"["events",2,["dismissDetail"]]"#,
            #"["create",5,"ts:slot"]"#, #"["props",5,{"name":"sidebar"}]"#,
            #"["create",6,"ts:text"]"#, #"["text",6,"channels"]"#, #"["insert",5,6,null]"#, #"["insert",2,5,null]"#,
            #"["create",3,"ts:screen"]"#, #"["props",3,{"title":"general"}]"#,
            #"["insert",2,3,null]"#, #"["insert",1,2,null]"#, #"["insert",0,1,null]"#,
        ])))
        let size = SizeClassBox()
        size.value = .regular
        let controller = await host(tree, sizeClass: size)
        let nav = try XCTUnwrap(stack(in: controller))
        try tree.apply(WireDecoder.decode(openDetail(seq: 2, slot: 10, screen: 11)))
        await settle(controller)
        let before = nav.viewControllers.count

        size.value = .compact
        await settle(controller)
        XCTAssertFalse(nav.viewControllers.map(title).contains("Thread"), "the detail is not pushed over it")
        XCTAssertEqual(nav.viewControllers.count, before)
    }

    /// A screen whose only child is its floating action (no ordinary children) keeps the action.
    func testContentlessScreenKeepsItsFloatingAction() async throws {
        let tree = Tree()
        try tree.apply(WireDecoder.decode(Fixture.batch(seq: 1, ops: [
            #"["create",1,"ts:navigation"]"#,
            #"["create",2,"ts:screen"]"#, #"["props",2,{"title":"DMs"}]"#,
            #"["create",3,"ts:slot"]"#, #"["props",3,{"name":"floatingAction"}]"#,
            #"["create",4,"ts:text"]"#, #"["text",4,"Compose"]"#, #"["insert",3,4,null]"#,
            #"["insert",2,3,null]"#, #"["insert",1,2,null]"#, #"["insert",0,1,null]"#,
        ])))
        RenderCounter.reset()
        _ = await host(tree)
        XCTAssertGreaterThan(RenderCounter.counts[4] ?? 0, 0, "the floating action is drawn")
    }
}

/// The horizontal size class a test's tree is drawn at (nil: the window's own).
@Observable @MainActor
private final class SizeClassBox {
    var value: UserInterfaceSizeClass = .compact
}

private struct SizedTree: View {
    let tree: Tree
    let sizeClass: SizeClassBox?

    var body: some View {
        if let sizeClass {
            TreeView(tree: tree).environment(\.horizontalSizeClass, sizeClass.value)
        } else {
            TreeView(tree: tree)
        }
    }
}
