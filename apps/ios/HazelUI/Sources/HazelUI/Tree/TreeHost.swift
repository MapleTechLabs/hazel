import Foundation
import JavaScriptCore
import Observation
import QuartzCore

/// Joins a `JSEngine` to a `Tree`: batches decoded on the JS thread are applied on the main actor, and
/// the tree's `fire` and `reply` messages go back to `__hazel.receive(json)` on the JS thread.
@Observable
@MainActor
public final class TreeHost {
    @ObservationIgnored public let tree = Tree()
    @ObservationIgnored public let engine: JSEngine

    /// What the last batch cost (observed: a stats line can show it).
    public private(set) var batches = 0
    public private(set) var lastOps = 0
    public private(set) var lastBytes = 0
    public private(set) var lastApplyMs = 0.0
    /// The last batch the tree refused (out of order, unknown node), if any. It stays after the
    /// tree recovers, for the debug banner; `recovery` says whether it did.
    public private(set) var lastError: String?
    public private(set) var recovery: Recovery = .none
    /// The last uncaught JS exception, if any, and how many there were: a repeat of the same message
    /// is still a new one.
    public private(set) var lastException: String?
    public private(set) var exceptions = 0
    /// How many batches were refused.
    public private(set) var refusals = 0
    /// When each recent `resync` was asked (`CACurrentMediaTime`).
    @ObservationIgnored private var resyncs: [CFTimeInterval] = []

    /// After a refused batch: Swift asked JS for the whole tree (`resync`) and drops every batch until
    /// the `reset` one comes. A refused `reset`, or a fourth refusal within a minute, is not asked
    /// again: a bug that refuses every tree would otherwise resend it forever.
    public enum Recovery: Equatable, Sendable {
        case none, asked, recovered, failed
    }

    /// After each applied batch, with its trace and when applying began and ended (`CACurrentMediaTime`).
    @ObservationIgnored public var onApplied: ((Batch, BatchTrace, CFTimeInterval, CFTimeInterval) -> Void)?

    public init(engine: JSEngine) {
        self.engine = engine
        engine.onBatch = { [weak self] batch, trace in
            DispatchQueue.main.async {
                MainActor.assumeIsolated { self?.apply(batch, trace) }
            }
        }
        engine.onDecodeFailure = { [weak self] incompatible in
            DispatchQueue.main.async {
                guard let self else { return }
                self.refusals += 1
                self.lastError = incompatible ? "Unsupported wire version" : "Undecodable batch"
                let now = CACurrentMediaTime()
                self.resyncs.removeAll { now - $0 > 60 }
                guard !incompatible, self.recovery != .failed, self.resyncs.count < 3 else {
                    self.recovery = .failed
                    return
                }
                self.resyncs.append(now)
                self.recovery = .asked
                self.send(.resync(seq: self.tree.lastSeq), kind: "resync")
            }
        }
        engine.onException = { [weak self] message in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    self?.lastException = message
                    self?.exceptions += 1
                }
            }
        }
        tree.outbound = { [weak self] message in
            let kind = switch message {
            case let .fire(_, event, _, _): event
            case .reply: "reply"
            case .resync: "resync"
            }
            self?.send(message, kind: kind)
        }
    }

    /// Messages waiting for the JS thread, sent in one JS turn (`__hazel.receiveMany`): a burst of
    /// events (fast typing, a scroll's) is one entry into JS, one microtask drain, one render batch,
    /// not one each (G4: 100 separate turns cost about 45 ms).
    @ObservationIgnored private let outbox = Outbox()

    /// Sends one message to JS, in the next JS turn with any others sent before it runs; the turn is
    /// traced as the first one's `kind` (`press` for a press, as G4 counts it).
    public func send(_ message: Inbound, kind: String) {
        let json = String(decoding: WireEncoder.encode(message), as: UTF8.self)
        guard outbox.add(message, json) else { return }
        let outbox = self.outbox
        engine.perform(kind) { engine in TreeHost.deliver(outbox.take(), outbox: outbox, engine: engine) }
    }

    /// `__hazel.receiveMany(jsonArray)`; a bundle without it gets `receive(json)` per message, and
    /// one from before that (`__hazel.fire(id, event, payloadJson)`) its events, its replies dropped
    /// with a log line.
    nonisolated private static func deliver(_ due: [(Inbound, String)], outbox: Outbox, engine: JSEngine) {
        // Once the script has `receiveMany` it keeps it: asked again only until then.
        let receiver = outbox.hasMany ? .many : Receiver.of(engine)
        if receiver == .many { outbox.hasMany = true }
        switch receiver {
        case .many:
            engine.call("receiveMany", with: ["[" + due.map(\.1).joined(separator: ",") + "]"])
        case .one:
            for (_, json) in due { engine.call("receive", with: [json]) }
        case .legacy:
            for (message, _) in due { legacy(message, engine: engine) }
        }
    }

    nonisolated private static func legacy(_ message: Inbound, engine: JSEngine) {
        switch message {
        case let .fire(id, event, payload, _):
            let data = try? JSONSerialization.data(withJSONObject: WireEncoder.any(payload), options: [.fragmentsAllowed])
            engine.call("fire", with: [id, event, String(decoding: data ?? Data("{}".utf8), as: UTF8.self)])
        case let .reply(request, _, _):
            JSEngine.log.error("[shell] reply \(request) dropped: the bundle has no __hazel.receive")
        case .resync:
            JSEngine.log.error("[shell] resync dropped: the bundle has no __hazel.receive")
        }
    }

    /// What the bundle's `__hazel` takes. `__hazel` is assigned at the end of the script, so only a
    /// `receiveMany` answer is kept (`Outbox.hasMany`): an earlier message must not fix a lesser one.
    private enum Receiver {
        case many, one, legacy

        static func of(_ engine: JSEngine) -> Receiver {
            let kind = engine.evaluate(
                "typeof __hazel !== 'object' ? 0 : typeof __hazel.receiveMany === 'function' ? 2 : typeof __hazel.receive === 'function' ? 1 : 0",
                url: nil
            )?.toInt32() ?? 0
            return kind == 2 ? .many : kind == 1 ? .one : .legacy
        }
    }

    private func apply(_ batch: Batch, _ trace: BatchTrace) {
        // Batches sent before JS got the `resync` build on the tree Swift gave up on.
        if recovery == .asked, !batch.reset { return }
        let started = CACurrentMediaTime()
        do {
            try tree.apply(batch)
            if batch.reset {
                recovery = .recovered
                JSEngine.log.log("[tree] recovered at batch \(batch.seq)")
            }
        } catch {
            lastError = "batch \(batch.seq): \(error)"
            refusals += 1
            JSEngine.log.error("[tree] batch \(batch.seq) refused: \(error, privacy: .public)")
            resyncs.removeAll { started - $0 > 60 }
            if batch.reset || recovery == .failed || resyncs.count >= 3 {
                recovery = .failed
            } else {
                resyncs.append(started)
                recovery = .asked
                send(.resync(seq: tree.lastSeq), kind: "resync")
            }
        }
        let done = CACurrentMediaTime()
        batches += 1
        lastOps = batch.ops.count
        lastBytes = trace.bytes
        lastApplyMs = (done - started) * 1000
        onApplied?(batch, trace, started, done)
    }
}

/// `TreeHost`'s messages on their way to the JS thread: the first one added schedules the turn that
/// takes them all.
private final class Outbox: @unchecked Sendable {
    private let lock = NSLock()
    private var pending: [(Inbound, String)] = []
    /// Read and written on the JS thread only.
    var hasMany = false

    /// Whether the caller must schedule the turn (the outbox was empty).
    func add(_ message: Inbound, _ json: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        pending.append((message, json))
        return pending.count == 1
    }

    func take() -> [(Inbound, String)] {
        lock.lock()
        defer { lock.unlock() }
        let due = pending
        pending = []
        return due
    }
}
