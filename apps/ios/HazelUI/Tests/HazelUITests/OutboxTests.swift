import Foundation
import XCTest
@testable import HazelUI

/// `TreeHost.send` queues messages and delivers each burst in one `__hazel.receiveMany` turn, in
/// order; a bundle without it gets `receive` per message.
@MainActor
final class OutboxTests: XCTestCase {
    nonisolated private static let withMany = """
    var many = 0, single = 0, frames = []
    var __hazel = {
      receiveMany: function (json) { many++; frames = frames.concat(JSON.parse(json)) },
      receive: function (json) { single++; frames.push(JSON.parse(json)) },
    }
    """

    nonisolated private static let withoutMany = """
    var many = 0, single = 0, frames = []
    var __hazel = { receive: function (json) { single++; frames.push(JSON.parse(json)) } }
    """

    private struct Result {
        let many: Int32
        let single: Int32
        let ids: [Int32]
    }

    /// Sends `count` presses while the JS thread is held, so they land in one turn.
    private func burst(_ count: Int, script: String) -> Result {
        let host = TreeHost(engine: JSEngine())
        let engine = host.engine
        let ready = DispatchSemaphore(value: 0)
        engine.perform("boot") { engine in
            engine.boot(ready: [])
            engine.evaluate(script, url: nil)
            ready.signal()
        }
        ready.wait()
        let release = DispatchSemaphore(value: 0)
        engine.perform("hold") { _ in release.wait() }
        for id in 1...count {
            host.send(.fire(id: id, event: "press", payload: .object([:]), seq: 1), kind: "press")
        }
        release.signal()
        let done = DispatchSemaphore(value: 0)
        let result = Box<Result>()
        engine.perform("read") { engine in
            let ids = engine.evaluate("JSON.stringify(frames.map(function (f) { return f[1] }))", url: nil)!
                .toString()!
            result.value = Result(
                many: engine.evaluate("many", url: nil)!.toInt32(),
                single: engine.evaluate("single", url: nil)!.toInt32(),
                ids: (try? JSONDecoder().decode([Int32].self, from: Data(ids.utf8))) ?? []
            )
            done.signal()
        }
        done.wait()
        engine.stop()
        return result.value!
    }

    func testBurstIsOneReceiveManyTurnInOrder() {
        let result = burst(3, script: Self.withMany)
        XCTAssertEqual(result.many, 1)
        XCTAssertEqual(result.single, 0)
        XCTAssertEqual(result.ids, [1, 2, 3])
    }

    func testLaterSendIsItsOwnTurn() {
        let host = TreeHost(engine: JSEngine())
        let engine = host.engine
        let ready = DispatchSemaphore(value: 0)
        engine.perform("boot") { engine in
            engine.boot(ready: [])
            engine.evaluate(Self.withMany, url: nil)
            ready.signal()
        }
        ready.wait()
        // Each send waits for the JS thread to take the last: two turns, nothing lost.
        for id in 1...2 {
            host.send(.fire(id: id, event: "press", payload: .object([:]), seq: 1), kind: "press")
            let flushed = DispatchSemaphore(value: 0)
            engine.perform("sync") { _ in flushed.signal() }
            flushed.wait()
        }
        let done = DispatchSemaphore(value: 0)
        let many = Box<Int32>()
        engine.perform("read") { engine in many.value = engine.evaluate("many", url: nil)!.toInt32(); done.signal() }
        done.wait()
        engine.stop()
        XCTAssertEqual(many.value, 2)
    }

    func testBundleWithoutReceiveManyGetsEachMessage() {
        let result = burst(3, script: Self.withoutMany)
        XCTAssertEqual(result.many, 0)
        XCTAssertEqual(result.single, 3)
        XCTAssertEqual(result.ids, [1, 2, 3])
    }
}

/// A value written on one thread and read on another after a semaphore.
private final class Box<Value>: @unchecked Sendable {
    var value: Value?
}
