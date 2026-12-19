import Foundation
import XCTest
@testable import HazelUI

/// A refused batch no longer freezes the screen: Swift asks JS for the whole tree (`resync`) and
/// takes the `reset` batch that answers it.
@MainActor
final class RecoveryTests: XCTestCase {
    private func batch(_ seq: Int, _ ops: [Op], reset: Bool = false) -> Batch { Batch(seq: seq, ops: ops, reset: reset) }

    func testResetKeepsNodesThatStayAndTakesTheirFields() throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(batch(1, [
            .create(id: 1, tag: "ts:stack"), .props(id: 1, changed: ["gap": 2, "old": true]),
            .create(id: 4, tag: "ts:textField"), .insert(parent: 0, id: 1, before: nil),
            .insert(parent: 1, id: 4, before: nil), .command(request: 7, id: 4, name: .focus, args: .null),
        ]))
        let stack = try XCTUnwrap(tree.node(1))
        // Half applied, then refused: node 2 is in, node 9 is unknown; every later batch is out of order.
        XCTAssertThrowsError(try tree.apply(batch(2, [
            .create(id: 2, tag: "ts:text"), .insert(parent: 1, id: 2, before: nil), .props(id: 9, changed: ["a": 1]),
        ])))
        XCTAssertThrowsError(try tree.apply(batch(3, [])))

        try tree.apply(batch(7, [
            .create(id: 1, tag: "ts:stack"), .props(id: 1, changed: ["gap": 4]),
            .create(id: 3, tag: "#text"), .text(id: 3, text: "hi"),
            .insert(parent: 0, id: 1, before: nil), .insert(parent: 1, id: 3, before: nil),
        ], reset: true))
        XCTAssertEqual(tree.outline(), "#root#0\n  ts:stack#1 {gap=4}\n    #text#3 \"hi\"")
        XCTAssertTrue(tree.node(1) === stack, "a node that stays is the same object: its view stays")
        XCTAssertNil(tree.node(2))
        XCTAssertNil(tree.node(4))
        XCTAssertEqual(sent, [.reply(request: 7, ok: false, result: .string("node 4 was removed"))])
        XCTAssertEqual(tree.lastSeq, 7)
        try tree.apply(batch(8, [.props(id: 1, changed: ["gap": 5])]))
    }

    func testResetKeepsAHeldSubtreeUntilReleased() throws {
        let tree = Tree()
        try tree.apply(batch(1, [
            .create(id: 1, tag: "ts:toast"), .create(id: 2, tag: "ts:text"), .create(id: 3, tag: "ts:text"),
            .insert(parent: 0, id: 1, before: nil), .insert(parent: 1, id: 2, before: nil), .insert(parent: 1, id: 3, before: nil),
        ]))
        tree.hold(1)
        // The reset drops the toast and its first child, and moves the second to the root.
        try tree.apply(batch(9, [.create(id: 3, tag: "ts:text"), .insert(parent: 0, id: 3, before: nil)], reset: true))
        XCTAssertTrue(tree.isRetired(1))
        XCTAssertNotNil(tree.node(2), "the held toast's content stays readable while it exits")
        XCTAssertEqual(tree.node(1)?.children, [2], "a child the reset kept is no longer the toast's")
        tree.release(1)
        XCTAssertNil(tree.node(1))
        XCTAssertNil(tree.node(2))
        XCTAssertNotNil(tree.node(3), "releasing the toast does not free what the reset kept")
        XCTAssertEqual(tree.outline(), "#root#0\n  ts:text#3")
    }

    func testReleasingAHeldNodeNeverFreesADeepNodeTheResetKept() throws {
        let tree = Tree()
        try tree.apply(batch(1, [
            .create(id: 1, tag: "ts:toast"), .create(id: 2, tag: "ts:stack"), .create(id: 3, tag: "ts:text"),
            .insert(parent: 0, id: 1, before: nil), .insert(parent: 1, id: 2, before: nil), .insert(parent: 2, id: 3, before: nil),
        ]))
        tree.hold(1)
        // The reset drops the toast and its stack, and moves the stack's text to the root.
        try tree.apply(batch(9, [.create(id: 3, tag: "ts:text"), .insert(parent: 0, id: 3, before: nil)], reset: true))
        XCTAssertEqual(tree.node(2)?.children, [])
        tree.release(1)
        XCTAssertNil(tree.node(2))
        XCTAssertNotNil(tree.node(3))
        XCTAssertEqual(tree.outline(), "#root#0\n  ts:text#3")
    }

    func testNestedHoldsAcrossAResetReleaseInEitherOrder() throws {
        for innerFirst in [true, false] {
            let tree = Tree()
            try tree.apply(batch(1, [
                .create(id: 1, tag: "ts:toast"), .create(id: 2, tag: "ts:toast"),
                .insert(parent: 0, id: 1, before: nil), .insert(parent: 1, id: 2, before: nil),
            ]))
            tree.hold(1)
            tree.hold(2)
            try tree.apply(batch(9, [], reset: true))
            XCTAssertTrue(tree.isRetired(1))
            XCTAssertFalse(tree.isRetired(2), "the inner one is retired with its ancestor's release")
            if innerFirst {
                tree.release(2)
                XCTAssertNotNil(tree.node(2), "still readable inside the held ancestor")
                tree.release(1)
                XCTAssertNil(tree.node(2))
            } else {
                tree.release(1)
                XCTAssertNotNil(tree.node(2), "its own hold keeps it")
                tree.release(2)
                XCTAssertNil(tree.node(2))
            }
            XCTAssertNil(tree.node(1))
        }
    }

    func testAHeldNodeUnderAKeptOneUnderAHeldOneStays() throws {
        let tree = Tree()
        try tree.apply(batch(1, [
            .create(id: 1, tag: "ts:toast"), .create(id: 2, tag: "ts:stack"), .create(id: 3, tag: "ts:toast"),
            .insert(parent: 0, id: 1, before: nil), .insert(parent: 1, id: 2, before: nil), .insert(parent: 2, id: 3, before: nil),
        ]))
        tree.hold(1)
        tree.hold(3)
        // The reset keeps the stack (moved to the root) and drops both toasts.
        try tree.apply(batch(9, [.create(id: 2, tag: "ts:stack"), .insert(parent: 0, id: 2, before: nil)], reset: true))
        XCTAssertTrue(tree.isRetired(3), "outside every held subtree that lingers: retired itself")
        XCTAssertNotNil(tree.node(3))
        tree.release(3)
        XCTAssertNil(tree.node(3))
        tree.release(1)
        XCTAssertNil(tree.node(1))
        XCTAssertEqual(tree.outline(), "#root#0\n  ts:stack#2")
    }

    func testAResetNodeOwnsAnIdThatWasHeldUnderAnotherTag() throws {
        let tree = Tree()
        try tree.apply(batch(1, [.create(id: 1, tag: "ts:toast"), .insert(parent: 0, id: 1, before: nil)]))
        tree.hold(1)
        try tree.apply(batch(9, [.create(id: 1, tag: "ts:text"), .insert(parent: 0, id: 1, before: nil)], reset: true))
        XCTAssertEqual(tree.node(1)?.tag, "ts:text")
        XCTAssertFalse(tree.isRetired(1))
        tree.release(1)
        XCTAssertEqual(tree.node(1)?.tag, "ts:text", "releasing the old hold leaves the reset's node")
    }

    func testBadResetLeavesTheTreeAsItWas() throws {
        let tree = Tree()
        try tree.apply(batch(1, [.create(id: 1, tag: "ts:stack"), .insert(parent: 0, id: 1, before: nil)]))
        XCTAssertThrowsError(try tree.apply(batch(5, [.create(id: 2, tag: "ts:text"), .insert(parent: 0, id: 9, before: nil)], reset: true)))
        XCTAssertEqual(tree.outline(), "#root#0\n  ts:stack#1")
        XCTAssertEqual(tree.lastSeq, 1)
    }

    func testHeldSubtreeRemovalCancelsChildCommandsButPreservesMovedChildren() async throws {
        for mode in ["remove", "reset", "move"] {
            let tree = Tree()
            var replies: [Bool] = []
            tree.outbound = { if case let .reply(81, ok, _) = $0 { replies.append(ok) } }
            try tree.apply(batch(1, [
                .create(id: 1, tag: "ts:stack"), .create(id: 2, tag: "ts:list"),
                .insert(parent: 0, id: 1, before: nil), .insert(parent: 1, id: 2, before: nil),
            ]))
            tree.hold(1)
            var pending: CheckedContinuation<Void, Never>?
            var cancelled: Bool?
            tree.setCommandHandler(2) { _, _ in
                await withCheckedContinuation { pending = $0 }
                cancelled = Task.isCancelled
                return .null
            }
            try tree.apply(batch(2, [.command(request: 81, id: 2, name: .scrollTo, args: ["key": "a"])]))
            try await until("handler started") { pending != nil }

            let kept = mode == "move"
            let ops: [Op] = kept ? [.create(id: 2, tag: "ts:list"), .insert(parent: 0, id: 2, before: nil)] : []
            try tree.apply(mode == "remove" ? batch(3, [.remove(id: 1)]) : batch(3, ops, reset: true))
            XCTAssertNotNil(tree.node(2), "exit animation can still read the row")
            XCTAssertEqual(replies, kept ? [] : [false], mode)
            pending?.resume()
            try await until("handler returned") { cancelled != nil }
            XCTAssertEqual(cancelled, !kept, mode)
            tree.release(1)
            XCTAssertEqual(replies, [kept], mode)
            XCTAssertEqual(tree.node(2) != nil, kept, mode)
        }
    }

    func testResetKeepsCommandsWaitingOnNodesThatStay() async throws {
        let tree = Tree()
        var sent: [Inbound] = []
        tree.outbound = { sent.append($0) }
        try tree.apply(batch(1, [
            .create(id: 1, tag: "ts:textField"), .insert(parent: 0, id: 1, before: nil),
            .command(request: 4, id: 1, name: .focus, args: .null),
        ]))
        try tree.apply(batch(5, [.create(id: 1, tag: "ts:textField"), .insert(parent: 0, id: 1, before: nil)], reset: true))
        XCTAssertEqual(sent, [], "the view that will answer it is still there")
        tree.setCommandHandler(1) { _, _ in .null }
        try await until("replied") { !sent.isEmpty }
        XCTAssertEqual(sent, [.reply(request: 4, ok: true, result: .null)])
    }

    func testResyncWireRoundTrip() throws {
        let data = WireEncoder.encode(.resync(seq: 3))
        XCTAssertEqual(String(decoding: data, as: UTF8.self), "[\"resync\",3]")
        XCTAssertEqual(try WireDecoder.decodeInbound(data), .resync(seq: 3))
        let reset = try WireDecoder.decode(Data(#"{"v":2,"seq":9,"reset":true,"ops":[]}"#.utf8))
        XCTAssertTrue(reset.reset)
        XCTAssertFalse(try WireDecoder.decode(Data(#"{"v":2,"seq":9,"ops":[]}"#.utf8)).reset)
    }

    /// The JS side as `host.ts` answers: a `resync` gets the whole tree back as one `reset` batch.
    nonisolated private static let script = """
    var resyncs = []
    function post(batch) { __native.post(JSON.stringify(batch)) }
    var __hazel = {
      receiveMany: function (json) {
        JSON.parse(json).forEach(function (message) {
          if (message[0] !== "resync") return
          resyncs.push(message[1])
          post({ v: 2, seq: 4, reset: true, ops: [["create", 1, "ts:stack"], ["insert", 0, 1, null]] })
        })
      },
    }
    """

    private func until(_ what: String, _ condition: () -> Bool) async throws {
        for _ in 0 ..< 200 where !condition() { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(condition(), what)
    }

    private func boot(_ script: String) -> TreeHost {
        let host = TreeHost(engine: JSEngine())
        let ready = DispatchSemaphore(value: 0)
        host.engine.perform("boot") { engine in
            engine.boot(ready: [])
            engine.evaluate(script, url: nil)
            ready.signal()
        }
        ready.wait()
        return host
    }

    private func post(_ host: TreeHost, _ json: String) {
        host.engine.perform("post") { engine in _ = engine.evaluate("post(\(json))", url: nil) }
    }

    func testHostAsksOnceAndRecovers() async throws {
        let host = boot(Self.script)
        defer { host.engine.stop() }
        post(host, #"{"v":2,"seq":1,"ops":[["create",2,"ts:text"],["insert",0,2,null]]}"#)
        try await until("batch 1 applied") { host.tree.lastSeq == 1 }
        // A gap, then another: one resync, and the second is dropped while it is answered.
        post(host, #"{"v":2,"seq":3,"ops":[]}"#)
        post(host, #"{"v":2,"seq":4,"ops":[]}"#)
        try await until("recovered") { host.recovery == .recovered }
        XCTAssertEqual(host.tree.outline(), "#root#0\n  ts:stack#1")
        XCTAssertEqual(host.lastError, "batch 3: outOfOrder(expected: 2, got: 3)")
        let resyncs = await withCheckedContinuation { (done: CheckedContinuation<String?, Never>) in
            host.engine.perform("read") { engine in
                done.resume(returning: engine.evaluate("JSON.stringify(resyncs)", url: nil)?.toString())
            }
        }
        XCTAssertEqual(resyncs, "[1]")
        // Batches go on from the reset's seq.
        post(host, #"{"v":2,"seq":5,"ops":[["props",1,{"gap":2}]]}"#)
        try await until("batch 5 applied") { host.tree.lastSeq == 5 }
    }

    func testStaleResetCannotReplaceCommittedInput() throws {
        let tree = Tree()
        try tree.apply(batch(1, [.create(id: 1, tag: "ts:textField"), .insert(parent: 0, id: 1, before: nil)]))
        try tree.apply(batch(2, [.props(id: 1, changed: ["value": "editing"])]))
        let field = try XCTUnwrap(tree.node(1))
        for stale in [1, 2] {
            XCTAssertThrowsError(try tree.apply(batch(stale, [], reset: true)))
            XCTAssertEqual(tree.lastSeq, 2)
            XCTAssertTrue(tree.node(1) === field)
            XCTAssertEqual(field.string("value"), "editing")
        }
        try tree.apply(batch(4, [], reset: true))
        XCTAssertEqual(tree.lastSeq, 4)
        XCTAssertNil(tree.node(1))
    }

    func testRefusedResetIsNotAskedAgain() async throws {
        let host = boot(Self.script.replacingOccurrences(of: #"["insert", 0, 1, null]"#, with: #"["insert", 0, 99, null]"#))
        defer { host.engine.stop() }
        post(host, #"{"v":2,"seq":2,"ops":[]}"#)
        try await until("failed") { host.recovery == .failed }
        XCTAssertEqual(host.lastError, "batch 4: unknownNode(99)")
    }

    func testUncaughtExceptionIsKept() async throws {
        let host = boot(Self.script)
        defer { host.engine.stop() }
        host.engine.perform("throw") { engine in _ = engine.evaluate("throw new Error('boom')", url: nil) }
        try await until("exception kept") { host.lastException == "Error: boom" }
    }
}
