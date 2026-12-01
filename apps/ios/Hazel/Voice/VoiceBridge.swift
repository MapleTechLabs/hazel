import Foundation
import JavaScriptCore

/// `__native.shell.voice` (`script/shell.ts` `ShellVoice`): the script starts and steers one call at
/// a time (`VoiceSession`) and hears each change as a JSON snapshot on its own thread.
@MainActor
enum VoiceBridge {
    /// The call running now; a new `connect` ends the one before.
    private static var session: VoiceSession?

    /// The runtime `owner` is going (a sign-out, another install, `AppRuntime.stop`): its call goes
    /// with it, and a `connect` it asked for that has not run yet (a join whose credentials were
    /// still on their way) never starts one.
    static func endCall(for owner: VoiceOwner) {
        owner.stop()
        session?.disconnect()
        session = nil
    }

    /// Made on the script's thread (the install hook); every call hops to the main actor.
    nonisolated static func object(
        in context: JSContext,
        owner: VoiceOwner,
        onScript: @escaping @Sendable (@escaping @Sendable () -> Void) -> Void
    ) -> JSValue {
        let connect: @convention(block) (String, String, Bool, Bool, JSValue) -> Void = { url, token, muted, deafened, onEvent in
            let listener = Listener(onEvent)
            Task { @MainActor in
                guard !owner.isStopped else { return }
                session?.disconnect()
                let next = VoiceSession(muted: muted, deafened: deafened) { snapshot in
                    guard let data = try? JSONEncoder().encode(snapshot),
                          let json = String(data: data, encoding: .utf8) else { return }
                    onScript { _ = listener.value.call(withArguments: [json]) }
                }
                session = next
                next.connect(url: url, token: token)
            }
        }
        let setMuted: @convention(block) (Bool) -> Void = { muted in
            Task { @MainActor in session?.setMuted(muted) }
        }
        let setDeafened: @convention(block) (Bool) -> Void = { deafened in
            Task { @MainActor in session?.setDeafened(deafened) }
        }
        let setOutput: @convention(block) (String) -> Void = { id in
            Task { @MainActor in session?.setOutput(id) }
        }
        let disconnect: @convention(block) () -> Void = {
            Task { @MainActor in
                session?.disconnect()
                session = nil
            }
        }
        let cue: @convention(block) (String, Double) -> Void = { name, volume in
            Task { @MainActor in CallCues.play(name, volume: volume) }
        }
        let object = JSValue(newObjectIn: context)!
        object.setObject(connect, forKeyedSubscript: "connect" as NSString)
        object.setObject(setMuted, forKeyedSubscript: "setMuted" as NSString)
        object.setObject(setDeafened, forKeyedSubscript: "setDeafened" as NSString)
        object.setObject(setOutput, forKeyedSubscript: "setOutput" as NSString)
        object.setObject(disconnect, forKeyedSubscript: "disconnect" as NSString)
        object.setObject(cue, forKeyedSubscript: "cue" as NSString)
        return object
    }
}

/// One runtime's hold on calls: stopped once its script is going, read on both threads.
final class VoiceOwner: @unchecked Sendable {
    private let lock = NSLock()
    private var stopped = false

    var isStopped: Bool { lock.withLock { stopped } }
    func stop() { lock.withLock { stopped = true } }
}

/// The script's listener, called only on the script's thread.
private final class Listener: @unchecked Sendable {
    let value: JSValue
    init(_ value: JSValue) { self.value = value }
}
