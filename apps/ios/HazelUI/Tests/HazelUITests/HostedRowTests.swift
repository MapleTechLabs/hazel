import UIKit
import XCTest
@testable import HazelUI

/// A chat list's hosted rows (`ListEntry.hosted`): an extension under its message (an HTML render) is
/// read as a hosted entry at the height its view reports, placed as a live view where the message's
/// body ends, and let go when it is far out of view or leaves the list.
@MainActor
final class HostedRowTests: XCTestCase {
    private let messageId: NodeId = 2
    private let stackId: NodeId = 3

    /// A list of one message with only a header, and a render under it (`MessageList.ts`'s shape).
    private func makeTree() throws -> Tree {
        let tree = Tree()
        let row: JSONValue = ["time": "15:40", "body": [], "author": "Grace Hopper", "initials": "GH"]
        try tree.apply(Batch(seq: 1, ops: [
            .create(id: 1, tag: "hz:list"), .insert(parent: Tree.rootId, id: 1, before: nil),
            .create(id: messageId, tag: "hz:message"), .props(id: messageId, changed: ["row": row]),
            .insert(parent: 1, id: messageId, before: nil),
            .create(id: stackId, tag: "hz:stack"), .insert(parent: 1, id: stackId, before: nil),
            .create(id: 4, tag: "hz:ext"), .props(id: 4, changed: ["ext": "HtmlRender", "args": [:]]),
            .insert(parent: stackId, id: 4, before: nil),
        ]))
        return tree
    }

    func testSourceReadsTheRenderAsHostedAtItsReportedHeight() throws {
        let tree = try makeTree()
        XCTAssertTrue(ListSource.isHosted(try XCTUnwrap(tree.node(stackId)), in: tree))
        XCTAssertFalse(ListSource.isHosted(try XCTUnwrap(tree.node(messageId)), in: tree))

        var heights: [NodeId: CGFloat] = [:]
        let source = ListSource(tree: tree)
        source.hostedHeight = { heights[$0] }
        source.refresh(touched: [])
        // Newest first: the render, then its message.
        XCTAssertEqual(source.keys, [Int(stackId), Int(messageId)])
        XCTAssertEqual(source.entries.first, .hosted(height: ListSource.hostedEstimate))

        heights[stackId] = 312
        XCTAssertEqual(source.refresh(touched: [stackId]), [Int(stackId)])
        XCTAssertEqual(source.entries.first, .hosted(height: 312))
    }

    func testListPlacesTheViewUnderTheMessageBodyAndLetsItGo() throws {
        let tree = try makeTree()
        let source = ListSource(tree: tree)
        source.hostedHeight = { _ in 300 }
        source.refresh(touched: [])

        let list = MessageListView(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
        list.dark = false
        list.sizeClass = .compact
        let page = UIView()
        var asked: [Int] = []
        var released: [(Int, Bool)] = []
        list.hostedView = { key in asked.append(key); return page }
        list.onHostedReleased = { released.append(($0, $1)) }
        list.set(keys: source.keys, entries: source.entries, dirty: [])
        list.layoutIfNeeded()

        XCTAssertEqual(asked, [Int(stackId)])
        XCTAssertTrue(page.superview === list.scroll)
        XCTAssertEqual(page.bounds.height, 300)
        // At the message body's column, less the 8pt a page keeps around itself.
        let inset = RowRenderer.bodyX(list.context) - 8
        XCTAssertEqual(page.center.x - page.bounds.width / 2, inset, accuracy: 0.5)

        // The message sits right above the page's top, less what its avatar alone kept below its body.
        let message = try XCTUnwrap(list.layout(of: Int(messageId)))
        let body = try XCTUnwrap(message.bodyBottom)
        XCTAssertLessThan(body, message.height)
        let messageFrame = try XCTUnwrap(list.frameOfRow(Int(messageId)))
        let pageFrame = try XCTUnwrap(list.frameOfRow(Int(stackId)))
        XCTAssertEqual(messageFrame.minY - pageFrame.maxY, -(message.height - body), accuracy: 0.5)

        // The render leaves the list: its view goes with it.
        list.set(keys: [Int(messageId)], entries: [source.entries[1]], dirty: [])
        XCTAssertNil(page.superview)
        XCTAssertEqual(released.map(\.0), [Int(stackId)])
        XCTAssertEqual(released.map(\.1), [true])
    }
}
