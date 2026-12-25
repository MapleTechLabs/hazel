import SwiftUI
import XCTest
@testable import HazelUI

@MainActor
final class HostContractTests: XCTestCase {
    private func host(_ view: UIViewController) -> UIWindow {
        let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow()
        window.frame = CGRect(x: 0, y: 0, width: 402, height: 600)
        window.rootViewController = view
        window.makeKeyAndVisible()
        return window
    }

    func testGeneratedBindingsMatchInstalledViews() {
        XCTAssertEqual(Set(HostFeature.installed), Set(HostFeature.allCases))
        XCTAssertEqual(HostFeature.installed.count,HostFeature.allCases.count)
    }

    // Exercise the same bindings and action handlers the SwiftUI controls use. Capture the
    // actual outbound payload, including the node and sequence, before replacing the input.
    private func control(_ tag: String, _ props: [String: JSONValue], _ events: [String]) throws -> (Tree, Node) {
        let tree = Tree()
        try tree.apply(Batch(seq: 1, ops: [
            .create(id: 1, tag: tag), .props(id: 1, changed: props), .events(id: 1, names: events),
            .insert(parent: 0, id: 1, before: nil),
        ]))
        return (tree, try XCTUnwrap(tree.node(1)))
    }

    private func addButton(_ tree: Tree, to slot: String) throws -> Node {
        try tree.apply(Batch(seq: 2, ops: [
            .create(id: 2, tag: "ts:slot"), .props(id: 2, changed: ["name": .string(slot)]),
            .insert(parent: 1, id: 2, before: nil), .create(id: 3, tag: "ts:button"),
            .props(id: 3, changed: ["label": "Add"]), .events(id: 3, names: ["press"]),
            .insert(parent: 2, id: 3, before: nil),
        ]))
        return try XCTUnwrap(tree.node(3))
    }

    func testClipboardImageChecksHeadersStreamAndPixelBounds() async throws {
        func image(_ name: String, width: CGFloat = 2) async -> UIImage? {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let data = UIGraphicsImageRenderer(size: CGSize(width: width, height: 2), format: format).pngData {
                UIColor.red.setFill()
                $0.fill(CGRect(x: 0, y: 0, width: width, height: 2))
            }
            let url = URL(string: "https://clipboard.invalid/" + name + "?" + data.base64EncodedString())!
            let configuration = URLSessionConfiguration.ephemeral
            configuration.protocolClasses = [ClipboardFixture.self]
            return await withCheckedContinuation { continuation in
                ClipboardImage.load(url, configuration: configuration) { continuation.resume(returning: $0) }
            }
        }
        let valid = await image("valid")
        XCTAssertEqual(valid?.cgImage?.width, 2)
        for invalid in ["html", "oversize", "chunked", "partial", "corrupt", "error"] {
            let received = await image(invalid)
            XCTAssertNil(received, invalid)
        }
        let wide = await image("wide", width: 9000)
        XCTAssertNil(wide)
    }

    func testSecondaryDialogAction() throws {
        let (tree, node) = try control("ts:dialog", ["open": true], ["dismiss"])
        let button = try addButton(tree, to: "secondaryActions")
        var presses = 0, dismissals = 0
        tree.outbound = { if case .fire(3, "press", _, 2) = $0 { presses += 1 } }
        let actions = SystemActions(tree: tree, node: node, destructive: true) { dismissals += 1 }
        XCTAssertEqual(actions.nodes.map(\.id), [3])
        XCTAssertTrue(actions.press(button))
        try tree.apply(Batch(seq: 3, ops: [.props(id: 3, changed: ["disabled": true])]))
        XCTAssertFalse(actions.press(button))
        try tree.apply(Batch(seq: 4, ops: [.remove(id: 3)]))
        XCTAssertFalse(actions.press(button))
        XCTAssertEqual([presses, dismissals], [1, 1])
    }

    func testReenabledMenuDisplaysCurrentValueWithoutDispatching() async throws {
        func entries(_ value: Double, disabled: Bool) -> JSONValue {
            [["entries": [["id": "level", "label": "Volume", "disabled": .bool(disabled),
                 "range": ["min": 0, "max": 100, "step": 5, "value": .number(value)]]]]]
        }
        let (tree, node) = try control("ts:contextMenu", ["entries": entries(20, disabled: false)], ["change"])
        let menu = HzContextMenu(tree: tree, node: node)
        var sent = 0
        tree.outbound = { if case .fire(1, "change", _, _) = $0 { sent += 1 } }
        let entry = try XCTUnwrap(OverlayMenuEntry.groups(node[prop: "entries"]).first?.entries.first)
        var shown = try XCTUnwrap(menu.adjustment(entry.id)?.value)
        let binding = Binding(get: { shown }, set: { shown = $0 })
        let controller = UIHostingController(rootView: menu.editor(entry, level: binding))
        let window = host(controller)
        defer { window.isHidden = true }
        controller.view.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(50))
        try tree.apply(Batch(seq: 2, ops: [.props(id: 1, changed: ["entries": entries(50, disabled: true)])]))
        XCTAssertNil(menu.adjustment(entry.id))
        try await Task.sleep(for: .milliseconds(100))
        try tree.apply(Batch(seq: 3, ops: [.props(id: 1, changed: ["entries": entries(50, disabled: false)])]))
        for _ in 0..<50 where shown != 50 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(shown, 50)
        XCTAssertEqual(sent, 0)
    }

    func testHoverExitDismissesOnlyItsOwnPresentation() async throws {
        let tree = Tree()
        try tree.apply(Batch(seq: 1, ops: [
            .create(id: 4, tag: "ts:stack"), .insert(parent: 0, id: 4, before: nil),
            .create(id: 1, tag: "ts:popover"), .props(id: 1, changed: ["open": true, "trigger": "hover"]),
            .events(id: 1, names: ["dismiss"]), .insert(parent: 4, id: 1, before: nil),
        ]))
        let node = try XCTUnwrap(tree.node(1))
        _ = try addButton(tree, to: "anchor")
        var dismissed = 0
        tree.outbound = { if case .fire(1, "dismiss", _, _) = $0 { dismissed += 1 } }
        let state = PopoverActivation()
        XCTAssertFalse(state.visible(node))
        state.hover(true, tree: tree, node: node)
        XCTAssertTrue(state.visible(node))
        state.hover(false, tree: tree, node: node)
        XCTAssertTrue(state.visible(node), "the pointer can cross the gap into the card")
        state.hover(true, region: .content, tree: tree, node: node)
        try await Task.sleep(for: .milliseconds(350))
        XCTAssertTrue(state.visible(node))
        XCTAssertEqual(dismissed, 0)
        // The anchor can be entered before the content exit callback arrives.
        state.hover(true, tree: tree, node: node)
        state.hover(false, region: .content, tree: tree, node: node)
        try await Task.sleep(for: .milliseconds(350))
        XCTAssertTrue(state.visible(node))
        state.hover(false, tree: tree, node: node)
        try await Task.sleep(for: .milliseconds(350))
        XCTAssertFalse(state.visible(node))
        state.hover(false, tree: tree, node: node)
        state.dismiss(tree: tree, node: node)
        XCTAssertEqual(dismissed, 1)
        state.tap()
        state.hover(false, tree: tree, node: node)
        XCTAssertTrue(state.visible(node))
        let sheet = HzPopover(tree: tree, node: node).compactSheet(.compact, activation: state)
        sheet.close()
        XCTAssertTrue(node.flag("open"))
        XCTAssertFalse(state.visible(node))
        state.dismiss(tree: tree, node: node)
        XCTAssertEqual(dismissed, 2)
        state.hover(true, tree: tree, node: node)
        state.hover(false, tree: tree, node: node)
        try tree.apply(Batch(seq: 3, ops: [.props(id: 1, changed: ["trigger": "press"])]))
        try await Task.sleep(for: .milliseconds(350))
        XCTAssertTrue(state.visible(node))
        XCTAssertEqual(dismissed, 2)
    }

    func testInlineRowSVGIsBoundedAndCached() async throws {
        let images = RowImages()
        let xml = """
        <svg viewBox="0 0 16 8"><path d="M0 0Z0"/><rect width="16" height="8" fill="#ff0000"/></svg>
        """
        let src = "data:image/svg+xml;base64," + Data(xml.utf8).base64EncodedString()
        let result: UIImage? = await withCheckedContinuation { wait in
            images.load(src, pixels: 4096) { wait.resume(returning: $0) }
        }
        let image = try XCTUnwrap(result)
        let bitmap = try XCTUnwrap(image.cgImage)
        XCTAssertEqual(bitmap.width, 2048)
        XCTAssertEqual(bitmap.height, 1024)
        XCTAssertTrue(images.image(src, pixels: 2048) === image)
        XCTAssertTrue(images.image(src, pixels: 4096) === image)
        XCTAssertTrue(images.best(src) === image)
        XCTAssertEqual(RowImages.bucket(4096), 4096)
        var rgba = [UInt8](repeating: 0, count: 4)
        try rgba.withUnsafeMutableBytes { bytes in
            let pixel = try XCTUnwrap(CGContext(data: bytes.baseAddress, width: 1, height: 1, bitsPerComponent: 8,
                bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            pixel.draw(bitmap, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        }
        XCTAssertEqual(rgba, [255, 0, 0, 255])
    }

    func testDropUsesContentRepresentationAndRejectsBareURLs() async throws {
        let (tree, node) = try control("ts:composer", [:], ["files"])
        var received: [JSONValue] = []
        tree.outbound = { if case let .fire(1, "files", payload, _) = $0 { received.append(payload) } }
        func metadata() -> NSItemProvider {
            let item = NSItemProvider()
            item.registerDataRepresentation(forTypeIdentifier: "public.file-url", visibility: .all) { complete in
                complete(nil, CocoaError(.fileReadUnsupportedScheme))
                return nil
            }
            return item
        }
        let mixed = metadata()
        let content = Data("offered attachment".utf8)
        mixed.registerDataRepresentation(forTypeIdentifier: "public.plain-text", visibility: .all) { complete in
            complete(content, nil)
            return nil
        }
        let source = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
        let bytes = Data("a file-backed provider".utf8)
        try bytes.write(to: source)
        defer { try? FileManager.default.removeItem(at: source) }
        let document = try XCTUnwrap(NSItemProvider(contentsOf: source))
        XCTAssertFalse(NativeFiles.stage([metadata()], tree: tree, node: node))
        XCTAssertTrue(NativeFiles.stage([mixed, document], tree: tree, node: node))
        for _ in 0..<100 where received.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(received.count, 1)
        XCTAssertEqual(received.first?.object?["count"], 2)
        let transfer = try XCTUnwrap(received.first?.object?["transfer"]?.string)
        let files = NativeFiles.take(transfer)
        defer { for file in files { try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent()) } }
        XCTAssertEqual(try files.map { try Data(contentsOf: $0.url) }, [content, bytes])
    }

    func testStalledDropExpiresOnceAndCleansLateFiles() async throws {
        let (tree, node) = try control("ts:composer", [:], ["files"])
        var received: [JSONValue] = []
        tree.outbound = { if case let .fire(1, "files", payload, _) = $0 { received.append(payload) } }
        let first = NSItemProvider()
        first.registerDataRepresentation(forTypeIdentifier: "public.plain-text", visibility: .all) { complete in
            complete(Data("ready".utf8), nil)
            return nil
        }
        let slow = NSItemProvider()
        slow.registerDataRepresentation(forTypeIdentifier: "public.plain-text", visibility: .all) { complete in
            let delayed = SendableBox(complete)
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.8) {
                delayed.value(Data("late".utf8), nil)
            }
            return Progress(totalUnitCount: 1)
        }
        func folders() -> Set<String> {
            Set((try? FileManager.default.contentsOfDirectory(atPath: NativeFiles.directory.path)) ?? [])
        }
        let previous = folders()
        XCTAssertTrue(NativeFiles.stage([first, slow], tree: tree, node: node, timeout: .milliseconds(200)))
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(received, [["count": 0]])
        XCTAssertTrue(folders().subtracting(previous).isEmpty)
        try await Task.sleep(for: .milliseconds(650))
        defer {
            for event in received {
                guard let id = event.object?["transfer"]?.string else { continue }
                for file in NativeFiles.take(id) { try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent()) }
            }
        }
        XCTAssertEqual(received, [["count": 0]], "a late callback must not create another transfer")
        XCTAssertTrue(folders().subtracting(previous).isEmpty)
    }

    func testDropKeepsTypedFilesInSourceOrder() async throws {
        let (tree, node) = try control("ts:composer", [:], ["files"])
        var received: [JSONValue] = []
        tree.outbound = { if case let .fire(1, "files", payload, _) = $0 { received.append(payload) } }
        func provider(_ text: String) -> NSItemProvider {
            let item = NSItemProvider()
            item.registerDataRepresentation(forTypeIdentifier: "public.plain-text", visibility: .all) { completion in
                completion(Data(text.utf8), nil)
                return nil
            }
            return item
        }
        let empty = NSItemProvider()
        XCTAssertTrue(NativeFiles.stage([provider("first"), empty, provider("last")], tree: tree, node: node))
        for _ in 0..<100 where received.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertFalse(NativeFiles.stage([empty], tree: tree, node: node))
        XCTAssertEqual(received.count, 1)
        XCTAssertEqual(received.first?.object?["count"], 2)
        let transfer = try XCTUnwrap(received.first?.object?["transfer"]?.string)
        let files = NativeFiles.take(transfer)
        defer { for file in files { try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent()) } }
        XCTAssertEqual(try files.map { try Data(contentsOf: $0.url) }, [Data("first".utf8), Data("last".utf8)])
        XCTAssertTrue(NativeFiles.take(transfer).isEmpty)
    }

    func testAccessibleRowPressPreservesEachAttachmentID() throws {
        let list = MessageListView(frame: CGRect(x: 0, y: 0, width: 390, height: 440))
        let files = try ["A", "B"].map { id in
            try XCTUnwrap(RowData.attachment(["kind": "image", "id": .string(id), "name": .string(id)]))
        }
        let grid = RowRenderer.attachmentGrid(files, removable: false, RowContext(width: 350))
        var sent: [JSONValue] = []
        list.onAccessibilityEvent = { key, event, payload in
            XCTAssertEqual(key, 73)
            XCTAssertEqual(event, "press")
            sent.append(payload)
        }
        let actions = list.elements(73, grid).dropFirst()
        XCTAssertEqual(actions.compactMap(\.accessibilityLabel), ["Open A", "Open B"])
        for action in actions { XCTAssertTrue(action.accessibilityActivate()) }
        XCTAssertEqual(sent, [["id": "A"], ["id": "B"]])
        let first = try XCTUnwrap(grid.targets.first)
        let row = RowLayout.Target(rect: first.rect, event: "press", payload: [:], label: "Whole", role: .button)
        let mixed = RowLayout(width: 350, height: 200, items: [], targets: [row, first])
        XCTAssertEqual(list.elements(73, mixed).dropFirst().compactMap(\.accessibilityLabel), ["Open A"])
        let single = RowLayout(width: 350, height: 200, items: [], targets: [row])
        XCTAssertEqual(list.elements(73, single).dropFirst().compactMap(\.accessibilityLabel), ["Whole"])

        let (tree, root) = try control("ts:list", [:], [])
        try tree.apply(Batch(seq: 2, ops: [.create(id: 73, tag: "ts:message"),
                                           .insert(parent: 1, id: 73, before: nil)]))
        let bridged = MessageListView(frame: list.frame)
        let bridge = ListBridge(tree: tree, node: root)
        bridge.attach(bridged)
        defer { bridge.detach() }
        XCTAssertEqual(bridged.elements(73, single).count, 1, "no inert button beside static text")
        try tree.apply(Batch(seq: 3, ops: [.events(id: 1, names: ["press"])]))
        let ancestorPress = try XCTUnwrap(bridged.elements(73, single).dropFirst().first)
        XCTAssertTrue(ancestorPress.accessibilityActivate())
        try tree.apply(Batch(seq: 4, ops: [.events(id: 1, names: [])]))
        XCTAssertFalse(ancestorPress.accessibilityActivate(), "a removed handler cannot consume a stale press")

        // Message rows have their own pressAttachment event. Activate the second
        // image through the mounted list's real accessibility container too.
        let controller = UIViewController()
        let window = host(controller)
        defer { window.isHidden = true }
        controller.view.addSubview(list)
        var message = try XCTUnwrap(RowData(row: ["time": "10:00", "body": [], "author": "Alex"], grouped: false))
        message.files = files
        list.onAccessibilityEvent = { key, event, payload in
            XCTAssertEqual(key, 88)
            XCTAssertEqual(event, "pressAttachment")
            sent.append(payload)
        }
        list.set(keys: [88], entries: [.message(message)], dirty: [88])
        list.layoutIfNeeded()
        let tiles = (list.accessibilityElements as? [UIAccessibilityElement] ?? []).filter {
            $0.accessibilityLabel == "Open B"
        }
        XCTAssertEqual(tiles.count, 1)
        let second = try XCTUnwrap(tiles.first)
        XCTAssertTrue(second.accessibilityTraits.contains([.image, .button]))
        XCTAssertTrue(second.accessibilityActivate())
        XCTAssertEqual(sent, [["id": "A"], ["id": "B"], ["id": "B"]])
    }

    func testSVGCloseRequiresAnExplicitNextCommand() {
        for close in ["z", "Z"] {
            var scanner = PathData.Scanner(Array("1 2".utf8))
            XCTAssertNil(scanner.command(after: close.utf8.first!))
            var next = PathData.Scanner(Array("M4 5".utf8))
            XCTAssertEqual(next.command(after: close.utf8.first!), UInt8(ascii: "M"))
        }
    }

    func testLightboxMenuDispatchesOnlyTheCurrentLeaf() async throws {
        let photo = LightboxItem(id: "sample", url: "data:image/svg+xml,%3Csvg viewBox='0 0 1 1'/%3E",
                                 name: "Test", width: 1, height: 1)
        let controller = LightboxController(items: [photo], index: 0)
        var actions: [String] = [], changes: [Int] = []
        controller.onAction = { actions.append($0) }
        controller.onChange = { changes.append($0) }
        let copy = OverlayMenuEntry(id: "copy", label: "Copy")
        let nested = OverlayMenuEntry(id: "share", label: "Share", entries: [OverlayMenuEntry(id: "link", label: "Copy link")])
        let volume = OverlayMenuEntry(id: "volume", label: "Volume",
            range: OverlayMenuRange(value: 10, min: 0, max: 100, step: 1))
        controller.entries = [OverlayMenuGroup(entries: [copy, nested, volume])]
        let window = host(controller)
        defer { window.isHidden = true }
        func find(_ view: UIView) -> UIButton? {
            if let button = view as? UIButton, button.accessibilityLabel == "Image actions" { return button }
            return view.subviews.lazy.compactMap(find).first
        }
        let button = try XCTUnwrap(find(controller.view))
        let items = try XCTUnwrap(button.menu?.children)
        let direct = try XCTUnwrap(items.first as? UIAction)
        // The menu does nothing until the viewer has opened, which takes as long as the machine needs.
        for _ in 0..<1000 where controller.phase != .open { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(controller.phase, .open, "The viewer did not finish opening")
        button.sendAction(direct)
        XCTAssertEqual(actions, ["copy"])
        XCTAssertTrue(changes.isEmpty, "an action must not change the page")
        XCTAssertTrue((items.last as? UIAction)?.attributes.contains(.disabled) == true)
        let child = try XCTUnwrap((items[1] as? UIMenu)?.children.first as? UIAction)
        // UIKit can deliver the original actions after the model refreshes the menu.
        var renamed = copy
        renamed.label = "Copy image"
        var updated = nested
        updated.entries?[0].checked = true
        controller.entries = [OverlayMenuGroup(entries: [renamed, updated])]
        button.sendAction(direct)
        button.sendAction(child)
        XCTAssertEqual(actions, ["copy", "copy", "link"])
        actions.removeAll()
        renamed.disabled = true
        updated.entries?[0].disabled = true
        controller.entries = [OverlayMenuGroup(entries: [renamed, updated])]
        button.sendAction(direct)
        button.sendAction(child)
        var blocked = nested
        blocked.disabled = true
        controller.entries = [OverlayMenuGroup(entries: [blocked])]
        button.sendAction(child)
        for replacement in [
            OverlayMenuEntry(id: "copy", label: "Copy", destructive: true),
            OverlayMenuEntry(id: "copy", label: "Copy", entries: [copy]),
            OverlayMenuEntry(id: "copy", label: "Copy", range: volume.range),
        ] {
            controller.entries = [OverlayMenuGroup(entries: [replacement])]
            button.sendAction(direct)
        }
        controller.entries = []
        button.sendAction(child)
        XCTAssertTrue(actions.isEmpty, "a stale action cannot select a disabled, changed-kind or removed entry")
        XCTAssertTrue(changes.isEmpty)
    }

    func testRangeAdjustmentRejectsObsoleteMenu() throws {
        let entry: JSONValue = ["id": "level", "label": "Volume",
            "range": ["min": 0, "max": 100, "step": 5, "value": 20]]
        let (tree, node) = try control("ts:contextMenu", ["entries": [["entries": [entry]]]], ["change"])
        let menu = HzContextMenu(tree: tree, node: node)
        var changes: [JSONValue] = []
        tree.outbound = { if case let .fire(1, "change", payload, _) = $0 { changes.append(payload) } }
        XCTAssertTrue(menu.adjust("level", to: 35))
        XCTAssertFalse(menu.adjust("level", to: 101))
        XCTAssertFalse(menu.adjust("level", to: .nan))
        XCTAssertNotNil(menu.adjustment("level"))
        let invalid: [OverlayMenuRange] = [
            .init(value: 2, min: 2, max: 2, step: 1), .init(value: 5, min: 1, max: 9, step: 0),
            .init(value: 10, min: 1, max: 9, step: 1)
        ]
        for range in invalid {
            XCTAssertNil(OverlayMenuEntry(id: "level", label: "Volume", range: range).adjustableRange)
        }
        let (silentTree, silentNode) = try control("ts:contextMenu", ["entries": [["entries": [entry]]]], [])
        XCTAssertNil(HzContextMenu(tree: silentTree, node: silentNode).adjustment("level"))
        let submenu: JSONValue = ["id": "audio", "label": "Audio", "entries": [entry]]
        try tree.apply(Batch(seq: 2, ops: [.props(id: 1, changed: ["entries": [["entries": [submenu]]]])]))
        XCTAssertFalse(menu.adjust("level", to: 40))
        XCTAssertEqual(changes, [["id": "level", "value": 35]])
    }

    func testSearchResultsAndFooterActivation() throws {
        let (tree, node) = try control("ts:select", ["options": [
            ["value": "a", "label": "Alice"], ["value": "b", "label": "Bob", "description": "Seattle"],
            ["value": "z", "label": "Zürich", "description": "Café"]
        ]], ["change", "query"])
        let button = try addButton(tree, to: "footer")
        let select = HzSelect(tree: tree, node: node)
        var events: [String] = []
        tree.outbound = {
            if case let .fire(id, event, data, _) = $0 {
                events.append("\(id) \(event) " + (data.object?["text"]?.string ?? data.object?["value"]?.string ?? ""))
            }
        }
        XCTAssertEqual(select.results(for: "zur").map(\.value), ["z"])
        XCTAssertEqual(select.results(for: "CAFÉ").map(\.value), ["z"])
        XCTAssertEqual(select.results(for: "cafe").map(\.value), ["z"])
        select.search("sea")
        XCTAssertEqual(select.results(for: "sea").map(\.value), ["b"])
        select.selection.wrappedValue = "b"
        select.selection.wrappedValue = "obsolete"
        let footer = try XCTUnwrap(tree.slot("footer", of: node))
        XCTAssertTrue(HzButton.activate(tree, try XCTUnwrap(tree.content(of: footer).first)))
        try tree.apply(Batch(seq: 3, ops: [.props(id: 3, changed: ["loading": true])]))
        XCTAssertFalse(HzButton.activate(tree, button))
        XCTAssertEqual(events, ["1 query sea", "1 change b", "3 press "])
    }

    func testReorderUsesCurrentNeighbors() throws {
        func tabs(_ ids: [String]) -> JSONValue {
            .array(ids.map { ["id": .string($0), "label": .string($0)] })
        }
        let (tree, node) = try control("ts:tabBar", ["tabs": tabs(["a","b","c","d"]), "reorderable": true], ["move"])
        let bar = PageTabs(tree: tree, node: node)
        var moves: [JSONValue] = []
        tree.outbound = { if case let .fire(1, "move", payload, _) = $0 { moves.append(payload) } }
        XCTAssertTrue(bar.move("b", earlier: false))
        try tree.apply(Batch(seq: 2, ops: [.props(id: 1, changed: ["tabs": tabs(["b","a","c"])])]))
        XCTAssertTrue(bar.move("a", earlier: false))
        XCTAssertTrue(bar.move("c", earlier: true))
        XCTAssertFalse(bar.move("d", earlier: true))
        try tree.apply(Batch(seq: 3, ops: [.props(id: 1, changed: ["reorderable": false])]))
        XCTAssertFalse(bar.move("b", earlier: false))
        XCTAssertEqual(moves, [["id":"b","before":"d"], ["id":"a","before":.null], ["id":"c","before":"a"]])
    }

    func testMediaOverflowOnlyWhilePresent() throws {
        let (tree, node) = try control("ts:attachmentGrid", ["more": 2], ["pressMore"])
        let grid = HzAttachmentGrid(tree: tree, node: node)
        var requests = 0
        tree.outbound = { if case .fire(1, "pressMore", _, _) = $0 { requests += 1 } }
        XCTAssertTrue(grid.showAll())
        try tree.apply(Batch(seq: 2, ops: [.props(id: 1, changed: ["more": 0])]))
        XCTAssertFalse(grid.showAll())
        try tree.apply(Batch(seq: 3, ops: [.props(id: 1, changed: ["more": 1.5])]))
        XCTAssertFalse(grid.showAll())
        XCTAssertEqual(requests, 1)
    }

    func testMixedSelectionActivatesOnce() throws {
        let (tree, node) = try control("ts:toggle", ["indeterminate": true, "checked": true], ["change"])
        let toggle = HzToggle(tree: tree, node: node)
        var changes: [JSONValue] = []
        tree.outbound = { if case let .fire(1, "change", value, _) = $0 { changes.append(value) } }
        toggle.selection.wrappedValue.toggle()
        try tree.apply(Batch(seq: 2, ops: [.props(id: 1, changed: ["indeterminate": false, "disabled": true])]))
        XCTAssertTrue(toggle.selection.wrappedValue)
        toggle.selection.wrappedValue.toggle()
        XCTAssertEqual(changes, [["checked": true]])
    }

    func testIntegrationFieldsStartProtected() async throws {
        for (locked, size) in [(false, UserInterfaceSizeClass.compact), (true, .compact), (false, .regular), (true, .regular)] {
            let tree = Tree()
            try tree.apply(Batch(seq: 1, ops: [
                .create(id: 1, tag: "ts:textField"),
                .props(id: 1, changed: ["label": "Integration", "secret": true, "readOnly": .bool(locked),
                    "copyable": .bool(locked), "value": ["text": "synthetic", "rev": 0, "edit": 0]]),
                .events(id: 1, names: ["change", "copy"]), .insert(parent: 0, id: 1, before: nil)
            ]))
            let controller = UIHostingController(rootView: TreeView(tree: tree).environment(\.horizontalSizeClass, size))
            let window = host(controller)
            defer { window.isHidden = true }
            func field(_ view: UIView) -> UITextField? {
                if let field = view as? UITextField { return field }
                return view.subviews.lazy.compactMap(field).first
            }
            try await Task.sleep(for: .milliseconds(120))
            let control = try XCTUnwrap(field(controller.view))
            XCTAssertTrue(control.isSecureTextEntry)
            XCTAssertTrue(control.text?.count == 9)
            XCTAssertFalse(control.accessibilityValue?.contains("synthetic") == true)
            XCTAssertEqual(control.isEnabled, !locked)
            func action(_ label: String, _ view: UIView) -> UIButton? {
                if let button = view as? UIButton, button.accessibilityLabel == label { return button }
                return view.subviews.lazy.compactMap { action(label, $0) }.first
            }
            var copies = 0
            tree.outbound = { if case .fire(1, "copy", _, _) = $0 { copies += 1 } }
            XCTAssertNil(action("Hide", controller.view))
            XCTAssertEqual(copies, 0)
            let reveal = try XCTUnwrap(action("Reveal", controller.view))
            XCTAssertGreaterThanOrEqual(reveal.bounds.height, 44)
            XCTAssertGreaterThanOrEqual(reveal.bounds.width, 44)
            let center = reveal.convert(CGPoint(x: reveal.bounds.midX, y: reveal.bounds.midY), to: window)
            XCTAssertTrue(window.hitTest(center, with: nil) === reveal)
            reveal.sendActions(for: .touchUpInside)
            try await Task.sleep(for: .milliseconds(130))
            XCTAssertFalse(try XCTUnwrap(field(controller.view)).isSecureTextEntry)
            try XCTUnwrap(action("Hide", controller.view)).sendActions(for: .touchUpInside)
            try await Task.sleep(for: .milliseconds(130))
            XCTAssertTrue(try XCTUnwrap(field(controller.view)).isSecureTextEntry)
            XCTAssertEqual(copies, 0)
            if locked {
                try XCTUnwrap(action("Copy", controller.view)).sendActions(for: .touchUpInside)
                XCTAssertEqual(copies, 1)
                XCTAssertTrue(try XCTUnwrap(field(controller.view)).isSecureTextEntry)
            } else {
                XCTAssertNil(action("Copy", controller.view))
            }

            try XCTUnwrap(action("Reveal", controller.view)).sendActions(for: .touchUpInside)
            try await Task.sleep(for: .milliseconds(130))
            if !locked {
                let input = try XCTUnwrap(RevisionedText.live[1]?.value)
                input.type("local change")
                try tree.apply(Batch(seq: 2, ops: [
                    .props(id: 1, changed: ["value": ["text": "local change", "rev": 1, "edit": 0]])
                ]))
                try await Task.sleep(for: .milliseconds(130))
                XCTAssertFalse(try XCTUnwrap(field(controller.view)).isSecureTextEntry, "an echo should keep editing")
            }
            try tree.apply(Batch(seq: locked ? 2 : 3, ops: [
                .props(id: 1, changed: ["value": ["text": "replacement", "rev": 1, "edit": 1]])
            ]))
            try await Task.sleep(for: .milliseconds(130))
            let replacement = try XCTUnwrap(field(controller.view))
            XCTAssertTrue(replacement.isSecureTextEntry, "revealing one value must not reveal the next")
            XCTAssertEqual(replacement.text?.count, 11)
            XCTAssertFalse(replacement.accessibilityValue?.contains("replacement") == true)
            XCTAssertEqual(copies, locked ? 1 : 0)
        }
    }

    func testPinnedJumpCentersRequestedKey() async throws {
        let tree = Tree()
        var ops: [Op] = [.create(id: 1, tag: "ts:list"), .insert(parent: 0, id: 1, before: nil)]
        for n in 0..<53 {
            let row: JSONValue = ["time": "15:40", "body": [], "author": .string("Author \(n)"), "initials": "GH"]
            ops += [.create(id: n+2, tag: "ts:message"),
                    .props(id: n+2, changed: ["key": .string("m\(n)"), "row": row, "grouped": .bool(n % 3 == 0)]),
                    .insert(parent: 1, id: n+2, before: nil)]
        }
        try tree.apply(Batch(seq: 1, ops: ops))
        let controller = UIViewController()
        let window = host(controller)
        let view = MessageListView(frame: CGRect(x: 0, y: 100, width: 380, height: 300))
        controller.view.addSubview(view)
        let bridge = ListBridge(tree: tree, node: try XCTUnwrap(tree.node(1)))
        bridge.attach(view)
        defer { bridge.detach(); window.isHidden = true }
        view.layoutIfNeeded()
        var replies = [JSONValue]()
        tree.outbound = { if case let .reply(_, true, result) = $0 { replies.append(result) } }
        try tree.apply(Batch(seq: 2, ops: [
            .command(request: 1, id: 1, name: .scrollTo, args: ["key": "m11", "center": true])
        ]))
        try await Task.sleep(for: .milliseconds(650))
        let rect = try XCTUnwrap(view.frameOfRow(13))
        XCTAssertEqual(rect.midY, view.bounds.midY, accuracy: 2)
        let element = try XCTUnwrap((view.accessibilityElements as? [UIAccessibilityElement])?.first {
            $0.accessibilityLabel?.contains("Author 11") == true
        })
        let center = UIAccessibility.convertToScreenCoordinates(view.bounds, in: view).midY
        XCTAssertEqual(element.accessibilityFrame.midY, center, accuracy: 2)
        XCTAssertNotEqual(view.frameOfRow(11)?.height, rect.height)
        let layer = try XCTUnwrap(view.scroll.layer.sublayers?.first { abs($0.frame.midY - view.scroll.contentOffset.y - view.bounds.midY) <= 2 })
        XCTAssertNotNil(layer.contents)
        XCTAssertEqual(replies.count, 1)
        XCTAssertEqual(replies.first?.object?["key"]?.string, "m11")
        XCTAssertEqual(replies.first?.object?["placement"]?.string, "exact")
        // A page of older messages arrives, followed by an edge jump in the same commit
        // as a spinner. The independent AX frame must follow the requested stable key.
        let older: JSONValue = ["time":"15:00","body":[],"author":"Older","initials":"O"]
        try tree.apply(Batch(seq: 3, ops: [
            .create(id: 80, tag: "ts:message"),
            .props(id: 80, changed: ["key":"older","row":older]),
            .insert(parent:1,id:80,before:2)
        ]))
        try await Task.sleep(for:.milliseconds(180))
        let after = try XCTUnwrap((view.accessibilityElements as? [UIAccessibilityElement])?.first {
            $0.accessibilityLabel?.contains("Author 11") == true
        })
        XCTAssertEqual(after.accessibilityFrame.midY, center, accuracy: 1)
        try tree.apply(Batch(seq: 4, ops: [
            .props(id:1,changed:["loadingStart":true]),
            .command(request:2,id:1,name:.scrollTo,args:["key":"older","center":true])
        ]))
        for _ in 0..<100 where replies.count < 2 { try await Task.sleep(for:.milliseconds(10)) }
        XCTAssertEqual(replies.last?.object?["key"]?.string,"older")
        XCTAssertEqual(replies.last?.object?["placement"]?.string,"clamped")
        var rejected = [Int]()
        tree.outbound = { if case let .reply(request, false, _) = $0 { rejected.append(request) } }
        try tree.apply(Batch(seq:5,ops:[.remove(id:80),
            .command(request:3,id:1,name:.scrollTo,args:["key":"older","center":true])]))
        for _ in 0..<100 where rejected.isEmpty { try await Task.sleep(for:.milliseconds(10)) }
        XCTAssertEqual(rejected,[3])
    }

    func testNextStaysInTheMountedFocusScope() async throws {
        let tree = Tree()
        try tree.apply(Batch(seq: 1, ops: [
            .create(id: 1, tag: "ts:screen"), .insert(parent: 0, id: 1, before: nil),
            .create(id: 2, tag: "ts:textField"), .insert(parent: 1, id: 2, before: nil),
            .create(id: 3, tag: "ts:sheet"), .insert(parent: 1, id: 3, before: nil),
            .props(id: 3, changed: ["open": .bool(true)]),
            .create(id: 4, tag: "ts:searchField"), .insert(parent: 3, id: 4, before: nil),
            .create(id: 5, tag: "ts:textArea"), .insert(parent: 3, id: 5, before: nil),
            .props(id: 5, changed: ["readOnly": .bool(true)]),
            .create(id: 6, tag: "ts:textField"), .insert(parent: 3, id: 6, before: nil),
            .create(id: 7, tag: "ts:searchField"), .insert(parent: 1, id: 7, before: nil),
        ]))
        var focused: [NodeId] = []
        for id: NodeId in [2, 4, 5, 6, 7] {
            _ = tree.setCommandHandler(id) { name, _ in
                XCTAssertEqual(name, .focus)
                focused.append(id)
                return .null
            }
        }
        XCTAssertTrue(tree.focusNextField(after: 4))
        XCTAssertFalse(tree.focusNextField(after: 6), "last field must not focus the obscured screen")
        try await Task.sleep(for: .milliseconds(10))
        XCTAssertEqual(focused, [6])
        try tree.apply(Batch(seq: 2, ops: [.props(id: 3, changed: ["open": .bool(false)])]))
        XCTAssertFalse(tree.focusNextField(after: 4), "dismissal can precede view disappearance")
        XCTAssertTrue(tree.focusNextField(after: 2))
        try await Task.sleep(for: .milliseconds(10))
        XCTAssertEqual(focused, [6, 7])
        XCTAssertTrue(tree.focusNextField(after: 2))
        try tree.apply(Batch(seq: 3, ops: [.detach(id: 7)]))
        try await Task.sleep(for: .milliseconds(10))
        XCTAssertEqual(focused, [6, 7], "detached target must not receive the queued focus")
        XCTAssertFalse(tree.focusNextField(after: 2))
    }

    func testRejectedDeltaIsInert() throws {
        let tree = Tree()
        try tree.apply(Batch(seq: 1, ops: [.create(id: 1, tag: "ts:button"), .insert(parent: 0, id: 1, before: nil)]))
        let button = try XCTUnwrap(tree.node(1))
        XCTAssertThrowsError(try tree.apply(Batch(seq: 2, ops: [
            .props(id: 1, changed: ["label": "changed"]), .text(id: 891, text: "bad")
        ])))
        XCTAssertThrowsError(try tree.apply(Batch(seq: 2, ops: [
            .create(id: 2, tag: "ts:stack"), .insert(parent: 2, id: 0, before: nil)
        ])))
        XCTAssertNil(tree.node(2))
        XCTAssertNil(tree.root.parent)
        XCTAssertNil(button.props["label"])
        XCTAssertTrue(tree.node(1) === button)
        XCTAssertEqual(tree.lastSeq, 1)
    }

    func testTransferIsScopedAndConsumableOnlyOnce() async throws {
        let trees = [Tree(),Tree()]
        var transfers: [Int:String] = [:]
        for (index, tree) in trees.enumerated() {
            try tree.apply(Batch(seq: 1, ops: [.create(id: 1, tag: "ts:composer"),
                .events(id: 1, names: ["files"]), .insert(parent: 0, id: 1, before: nil)]))
            tree.outbound = { if case let .fire(1, "files", payload, _) = $0 {
                transfers[index] = payload.object?["transfer"]?.string
            }}
            let provider = NSItemProvider()
            provider.registerDataRepresentation(forTypeIdentifier: "public.plain-text", visibility: .all) { completion in
                completion(Data("transfer-\(index)".utf8),nil)
                return nil
            }
            XCTAssertTrue(NativeFiles.stage([provider], tree: tree, node: try XCTUnwrap(tree.node(1))))
        }
        for _ in 0..<100 where transfers.count != trees.count { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(Set(transfers.values).count, 2)
        for index in trees.indices.reversed() {
            let transfer = try XCTUnwrap(transfers[index])
            let file = try XCTUnwrap(NativeFiles.take(transfer).first)
            defer { try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent()) }
            XCTAssertEqual(try Data(contentsOf: file.url), Data("transfer-\(index)".utf8))
            XCTAssertTrue(NativeFiles.take(transfer).isEmpty)
        }
    }

    func testHungCommandExpiresExactlyOnce() async throws {
        let tree = Tree()
        tree.commandTimeout = .milliseconds(30)
        var replies = [Bool]()
        tree.outbound = { if case let .reply(81, ok, _) = $0 { replies.append(ok) } }
        try tree.apply(Batch(seq: 1, ops: [.create(id: 1, tag: "ts:list"), .insert(parent: 0,id: 1,before:nil)]))
        tree.setCommandHandler(1) { _,_ in
            try? await Task.sleep(for:.seconds(3))
            return .null
        }
        try tree.apply(Batch(seq:2,ops:[.command(request:81,id:1,name:.scrollTo,args:["key":"missing"])]))
        try await Task.sleep(for:.milliseconds(130))
        XCTAssertEqual(replies,[false])
    }

    /// Waits until ten short waits in a row end on time, for at most a minute.
    private func mainThreadKeepsUp() async throws {
        let clock = ContinuousClock()
        let deadline = clock.now + .seconds(60)
        var onTime = 0
        while onTime < 10, clock.now < deadline {
            let started = clock.now
            try await Task.sleep(for: .milliseconds(20))
            onTime = clock.now - started < .milliseconds(100) ? onTime + 1 : 0
        }
    }

    func testSelectionReceiptNamesTheActualResponder() async throws {
        let tree = Tree()
        // What the receipts say is under test, not the time limit (`testHungCommandExpiresExactlyOnce`):
        // a slow simulator can hold the main thread for longer than the default allows.
        tree.commandTimeout = .seconds(30)
        try tree.apply(Batch(seq: 1, ops: [
            .create(id: 1, tag: "ts:searchField"),
            .props(id: 1, changed: ["value": ["text": "a🧪b", "rev": 0, "edit": 0]]),
            .insert(parent: 0, id: 1, before: nil)
        ]))
        let controller = UIHostingController(rootView: TreeView(tree: tree))
        let window = host(controller)
        defer { window.isHidden = true }
        func field(_ view: UIView) -> UITextField? {
            if let text = view as? UITextField { return text }
            return view.subviews.lazy.compactMap(field).first
        }
        try await Task.sleep(for: .milliseconds(150))
        let editor = try XCTUnwrap(field(controller.view))
        // The simulator's first keyboard can hold the main thread for seconds, so it comes up once
        // before the commands. They still start unfocused.
        XCTAssertTrue(editor.becomeFirstResponder())
        try await mainThreadKeepsUp()
        XCTAssertTrue(editor.resignFirstResponder())
        try await mainThreadKeepsUp()
        XCTAssertFalse(editor.isFirstResponder)
        var reports = [Bool]()
        tree.outbound = { message in
            if case let .reply(request, success, result) = message {
                reports.append(success)
                if request == 7 {
                    XCTAssertTrue(editor.isFirstResponder)
                    XCTAssertTrue(success, "Responder should confirm a valid UTF-16 range: \(result)")
                }
                if request == 7 && success {
                    XCTAssertTrue(editor.isFirstResponder)
                    let range = editor.selectedTextRange
                    XCTAssertEqual(range.map { editor.offset(from: editor.beginningOfDocument, to: $0.start) }, 1)
                    XCTAssertEqual(range.map { editor.offset(from: editor.beginningOfDocument, to: $0.end) }, 3)
                }
                // Refused for its range, not answered by the time limit.
                if request == 8 { XCTAssertEqual(result, .string("selection splits a character")) }
                if request == 9 && success { XCTAssertFalse(editor.isFirstResponder) }
            }
        }
        // Longer than `commandTimeout`, so a late command still answers with its own failure.
        func replied(_ count: Int) async throws -> Bool {
            let clock = ContinuousClock()
            let deadline = clock.now + .seconds(40)
            while reports.count < count, clock.now < deadline { try await Task.sleep(for: .milliseconds(15)) }
            if reports.count < count { XCTFail("No reply to command \(count) of 3; replies so far: \(reports)") }
            return reports.count >= count
        }
        try tree.apply(Batch(seq: 2, ops: [.command(request: 7, id: 1, name: .select, args: ["start": 1, "end": 3])]))
        guard try await replied(1) else { return }
        try tree.apply(Batch(seq: 3, ops: [.command(request: 8, id: 1, name: .select, args: ["start": 2, "end": 2])]))
        guard try await replied(2) else { return }
        try tree.apply(Batch(seq: 4, ops: [.command(request: 9, id: 1, name: .blur, args: .null)]))
        guard try await replied(3) else { return }
        XCTAssertEqual(reports, [true, false, true])
    }

    func testMarkedSubmitHonorsNewerDraftWithoutOverwritingIt() async throws {
        let (tree, _) = try control("ts:composer", ["canSend": true], ["change", "submit"])
        let controller = UIHostingController(rootView: TreeView(tree: tree))
        let window = host(controller)
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(150))
        let input = try XCTUnwrap(RevisionedText.live[1]?.value)
        let editor = try XCTUnwrap(input.editor)
        XCTAssertTrue(editor.becomeFirstResponder())
        editor.setMarkedText("候補", selectedRange: NSRange(location: 2, length: 0))
        XCTAssertNotNil(editor.markedTextRange)
        let rev = input.revisions.rev
        var changes: [JSONValue] = []
        var submissions: [JSONValue] = []
        tree.outbound = {
            if case let .fire(1, "submit", args, _) = $0 { submissions.append(args) }
            if case let .fire(1, "change", args, _) = $0 { changes.append(args) }
        }
        let value: JSONValue = ["text": "replacement", "rev": .number(Double(rev)), "edit": 1]
        try tree.apply(Batch(seq: 2, ops: [.props(id: 1, changed: ["value": value])]))
        for _ in 0..<50 where input.text != "replacement" { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(input.text, "replacement")
        XCTAssertNotNil(editor.markedTextRange)
        input.submit()
        XCTAssertNil(editor.markedTextRange)
        XCTAssertEqual(editor.text, "replacement")
        XCTAssertEqual(submissions, [["value": "replacement", "rev": .number(Double(rev)), "edit": 1]])
        XCTAssertTrue(changes.isEmpty)
        editor.insertText("!")
        XCTAssertEqual(input.text, "replacement!")
        XCTAssertEqual(changes.count, 1)
    }

    func testExplicitSubmitCommitsMarkedTextOnce() throws {
        let tree = Tree()
        try tree.apply(Batch(seq: 1, ops: [.create(id: 1, tag: "ts:composer"),
            .events(id: 1, names:["change","submit"]),.insert(parent:0,id:1,before:nil)]))
        let controller = UIViewController()
        let window = host(controller)
        defer { window.isHidden = true }
        let editor = ComposerUITextView(frame: CGRect(x:20,y:80,width:320,height:80),textContainer:nil)
        controller.view.addSubview(editor)
        XCTAssertTrue(editor.becomeFirstResponder())
        let input = RevisionedText()
        input.attach(tree, try XCTUnwrap(tree.node(1)))
        input.editor = editor
        var sent = [String]()
        tree.outbound = { if case let .fire(_, "submit", args, _) = $0, let text = args.object?["value"]?.string { sent.append(text) } }
        editor.setMarkedText("候補", selectedRange: NSRange(location:2,length:0))
        XCTAssertNotNil(editor.markedTextRange)
        XCTAssertTrue((editor.keyCommands ?? []).isEmpty)
        // A model acknowledgement of the previous revision must not eat marked input.
        input.receive(["text": "", "rev": 0, "edit": 0])
        XCTAssertTrue(sent.isEmpty)
        input.submit()
        XCTAssertNil(editor.markedTextRange)
        XCTAssertEqual(sent,["候補"])
    }

    func testRevisionCannotSplitAComposedCharacter() {
        var field = TextRevisions()
        _ = field.edit("e")
        _ = field.edit("e\u{301}")
        let rebased = field.receive(.init(text:"",rev:1,edit:1))
        XCTAssertEqual(rebased?.value, "é")
        XCTAssertNotNil(field.edit("é"), "canonically equal strings have different UTF-16 offsets")
        XCTAssertNil(TextRevisions.decode(["text":"a","rev":1.5,"edit":1]))
    }

    func testComposerPartState() {
        for size in [TesseraTheme.SizeClass.compact,.regular] {
            for pressed in [false,true] {
                for enabled in [false,true] {
                    for reduced in [false,true] {
                        let scale = ComposerSendStyle.scale(pressed:pressed,enabled:enabled,reduced:reduced,sizeClass:size)
                        XCTAssertEqual(scale, pressed && enabled && !reduced ? 0.96 : 1, accuracy: 0.00001)
                        let release = ComposerSendStyle.releaseAnimation(pressed: pressed, enabled: enabled,
                                                                         reduced: reduced, sizeClass: size)
                        if !pressed && enabled && !reduced {
                            XCTAssertNotNil(release)
                            XCTAssertEqual(release, controlAnimation(TesseraTheme.durationSeconds("fast"), reduceMotion: false))
                        } else {
                            XCTAssertNil(release)
                        }
                    }
                }
            }
        }
    }

    func testReplyAndEditCanBeCancelledWithoutSubmitting() async throws {
        for kind in ["reply", "edit"] {
            let tree = Tree()
            try tree.apply(Batch(seq: 1, ops: [.create(id: 1, tag: "ts:composer"),
                .props(id: 1, changed:["context":["kind":.string(kind),"text":"Synthetic","author":"Test"],"canSend":true]),
                .events(id: 1, names:["cancelContext","submit"]),.insert(parent:0,id:1,before:nil)]))
            let controller = UIHostingController(rootView: TreeView(tree:tree))
            let window = host(controller)
            defer { window.isHidden = true }
            var events = [String]()
            tree.outbound = { if case let .fire(_,event,_,_) = $0 { events.append(event) } }
            func cancel(_ view: UIView) -> UIButton? {
                if let button = view as? UIButton, button.accessibilityLabel == "Cancel "+kind { return button }
                return view.subviews.lazy.compactMap(cancel).first
            }
            try await Task.sleep(for: .milliseconds(150))
            let action = try XCTUnwrap(cancel(controller.view))
            action.sendActions(for: .touchUpInside)
            XCTAssertEqual(events, ["cancelContext"])
            let composer = HzComposer(tree: tree, node: try XCTUnwrap(tree.node(1)))
            XCTAssertTrue(composer.handleKey("escape", canSend: true))
            XCTAssertEqual(events, ["cancelContext", "cancelContext"])
            try tree.apply(Batch(seq:2,ops:[.props(id:1,changed:["context":.null])]))
            try await Task.sleep(for: .milliseconds(120))
            XCTAssertNil(cancel(controller.view))
        }
    }
}

private final class ClipboardFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        let name = url.lastPathComponent
        var headers = ["Content-Type": name == "html" ? "text/html" : "image/png"]
        if name == "oversize" { headers["Content-Length"] = "50000000" }
        let response = HTTPURLResponse(url: url, statusCode: name == "error" ? 404 : 200,
                                       httpVersion: nil, headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        let png = Data(base64Encoded: url.query!)!
        client?.urlProtocol(self, didLoad: name == "corrupt" ? Data("bad image".utf8) : png)
        if name == "chunked" {
            let block = Data(repeating: 0, count: 1024 * 1024)
            for _ in 0..<17 { client?.urlProtocol(self, didLoad: block) }
        }
        if name == "partial" { client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost)) }
        else { client?.urlProtocolDidFinishLoading(self) }
    }
}
