import Foundation
import JavaScriptCore
import QuartzCore
import XCTest
@testable import HazelUI

/// `JSCallbackPump` delivers a burst of callbacks (socket frames, HTTP events) in one entry into JS
/// (`__native.deliver`), so the microtasks they queue drain once: one render flush, not one each.
/// Printed as HAZELUI_TIMING lines.
final class PumpTests: XCTestCase {
    /// Each callback queues a "render flush" microtask unless one is already queued, as Effect UI's
    /// renderer does; `flushes` counts how many ran.
    private static let script = """
    var calls = 0, flushes = 0, queued = false, last = -1, ordered = true
    function onEvent(event) {
      if (event.n !== last + 1) ordered = false
      last = event.n
      calls++
      if (queued) return
      queued = true
      Promise.resolve().then(function () { queued = false; flushes++ })
    }
    """

    private struct Result {
        let calls: Int32
        let flushes: Int32
        let ordered: Bool
        let ms: Double
    }

    /// Posts `count` callbacks while the JS thread is held, so they all land in one pump flush.
    private func burst(_ count: Int, withDeliver: Bool) -> Result {
        let engine = JSEngine()
        let pump = JSCallbackPump(perform: { block in engine.perform("test") { _ in block() } })
        let ready = DispatchSemaphore(value: 0)
        let callback = Box<JSCallback>()
        engine.perform("boot") { engine in
            engine.boot(ready: [])
            engine.evaluate(Self.script, url: nil)
            if !withDeliver { engine.evaluate("delete __native.deliver", url: nil) }
            callback.value = JSCallback(engine.evaluate("onEvent", url: nil)!, pump: pump)
            ready.signal()
        }
        ready.wait()

        let release = DispatchSemaphore(value: 0)
        let started = Box<CFTimeInterval>()
        engine.perform("hold") { _ in release.wait(); started.value = CACurrentMediaTime() }
        for n in 0..<count { callback.value!.call([["type": "message", "n": n] as [String: any Sendable]]) }
        release.signal()

        let done = DispatchSemaphore(value: 0)
        let result = Box<Result>()
        engine.perform("read") { engine in
            let ms = (CACurrentMediaTime() - started.value!) * 1000
            result.value = Result(
                calls: engine.evaluate("calls", url: nil)!.toInt32(),
                flushes: engine.evaluate("flushes", url: nil)!.toInt32(),
                ordered: engine.evaluate("ordered", url: nil)!.toBool(),
                ms: ms
            )
            done.signal()
        }
        done.wait()
        engine.stop()
        return result.value!
    }

    func testBurstDrainsMicrotasksOnce() {
        let batched = burst(100, withDeliver: true)
        let separate = burst(100, withDeliver: false)
        print(String(
            format: "HAZELUI_TIMING pump 100 callbacks: deliver %d flushes %.2f ms; separate calls %d flushes %.2f ms",
            batched.flushes, batched.ms, separate.flushes, separate.ms
        ))
        XCTAssertEqual(batched.calls, 100)
        XCTAssertTrue(batched.ordered)
        XCTAssertEqual(batched.flushes, 1)
        XCTAssertEqual(separate.calls, 100)
        XCTAssertTrue(separate.ordered)
    }

    func testThrowingCallbackDoesNotStopTheRest() {
        let engine = JSEngine()
        let pump = JSCallbackPump(perform: { block in engine.perform("test") { _ in block() } })
        let ready = DispatchSemaphore(value: 0)
        let callbacks = Box<(JSCallback, JSCallback)>()
        engine.perform("boot") { engine in
            engine.boot(ready: [])
            engine.evaluate("var ran = 0; function bad() { throw new Error('boom') } function good() { ran++ }", url: nil)
            callbacks.value = (
                JSCallback(engine.evaluate("bad", url: nil)!, pump: pump),
                JSCallback(engine.evaluate("good", url: nil)!, pump: pump)
            )
            ready.signal()
        }
        ready.wait()
        let release = DispatchSemaphore(value: 0)
        engine.perform("hold") { _ in release.wait() }
        callbacks.value!.0.call([])
        callbacks.value!.1.call([])
        release.signal()
        let done = DispatchSemaphore(value: 0)
        let ran = Box<Int32>()
        engine.perform("read") { engine in ran.value = engine.evaluate("ran", url: nil)!.toInt32(); done.signal() }
        done.wait()
        engine.stop()
        XCTAssertEqual(ran.value, 1)
    }
}

/// A value written on one thread and read on another after a semaphore.
private final class Box<Value>: @unchecked Sendable {
    var value: Value?
}
