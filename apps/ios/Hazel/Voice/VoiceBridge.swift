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
        CallCenter.shared.forgetPresentation()
        hangUp()
    }

    /// The app leaves the call: the room, and the system's call (`CallCenter`).
    private static func hangUp() {
        session?.disconnect()
        session = nil
        CallCenter.shared.endCall()
    }

    /// The system's call screen hung up (or CallKit reset): the script hears `ended` and leaves.
    static func systemHungUp() {
        session?.disconnect(reason: "ended")
        session = nil
    }

    /// The system's call screen pressed mute (`mute`, `unmute`): the script decides.
    static func systemAsked(_ what: String) {
        session?.ask(what)
    }

    /// Made on the script's thread (the install hook); every call hops to the main actor.
    nonisolated static func object(
        in context: JSContext,
        owner: VoiceOwner,
        onScript: @escaping @Sendable (@escaping @Sendable () -> Void) -> Void
    ) -> JSValue {
        let connect: @convention(block) (String, String, String, String, Bool, Bool, JSValue) -> Void = {
            url, token, channelId, name, muted, deafened, onEvent in
            let listener = Listener(onEvent)
            Task { @MainActor in
                guard !owner.isStopped else { return }
                // The call before ends; CallKit's ends in `start` (unless it is this answered ring).
                session?.disconnect()
                session = nil
                let next = VoiceSession(muted: muted, deafened: deafened) { snapshot in
                    // The system's call follows the room's course.
                    if snapshot.phase == "connected" { CallCenter.shared.connected() }
                    if snapshot.phase == "disconnected", let reason = snapshot.reason, reason != "left", reason != "ended" {
                        CallCenter.shared.dropped(reason: reason)
                    }
                    guard let data = try? JSONEncoder().encode(snapshot),
                          let json = String(data: data, encoding: .utf8) else { return }
                    onScript { _ = listener.value.call(withArguments: [json]) }
                }
                session = next
                CallCenter.shared.start(channelId: channelId, name: name, micOff: muted || deafened)
                next.connect(url: url, token: token)
            }
        }
        let setMuted: @convention(block) (Bool) -> Void = { muted in
            Task { @MainActor in
                session?.setMuted(muted)
            }
        }
        let setDeafened: @convention(block) (Bool) -> Void = { deafened in
            Task { @MainActor in
                session?.setDeafened(deafened)
            }
        }
        let setOutput: @convention(block) (String) -> Void = { id in
            Task { @MainActor in session?.setOutput(id) }
        }
        let setPeerVolume: @convention(block) (String, Double) -> Void = { identity, volume in
            Task { @MainActor in session?.setVolume(volume, of: identity) }
        }
        let setCamera: @convention(block) (Bool) -> Void = { enabled in
            Task { @MainActor in session?.setCamera(enabled) }
        }
        let setCameraPosition: @convention(block) (String) -> Void = { position in
            Task { @MainActor in session?.setCameraPosition(position) }
        }
        let setScreenShare: @convention(block) (Bool) -> Void = { enabled in
            Task { @MainActor in session?.setScreenShare(enabled) }
        }
        let disconnect: @convention(block) () -> Void = {
            Task { @MainActor in hangUp() }
        }
        let cue: @convention(block) (String, Double) -> Void = { name, volume in
            Task { @MainActor in CallCues.play(name, volume: volume) }
        }
        let object = JSValue(newObjectIn: context)!
        object.setObject(connect, forKeyedSubscript: "connect" as NSString)
        object.setObject(setMuted, forKeyedSubscript: "setMuted" as NSString)
        object.setObject(setDeafened, forKeyedSubscript: "setDeafened" as NSString)
        object.setObject(setOutput, forKeyedSubscript: "setOutput" as NSString)
        object.setObject(setPeerVolume, forKeyedSubscript: "setPeerVolume" as NSString)
        object.setObject(setCamera, forKeyedSubscript: "setCamera" as NSString)
        object.setObject(setCameraPosition, forKeyedSubscript: "setCameraPosition" as NSString)
        object.setObject(setScreenShare, forKeyedSubscript: "setScreenShare" as NSString)
        object.setObject(disconnect, forKeyedSubscript: "disconnect" as NSString)
        object.setObject(cue, forKeyedSubscript: "cue" as NSString)
        let canOfferAnswer: @convention(block) (String, Double, JSValue) -> Void = { channel, started, reply in
            let listener = Listener(reply)
            Task { @MainActor in
                guard !owner.isStopped else { return }
                let allowed = CallCenter.shared.canOfferAnswer(channelId: channel, startedAt: started)
                onScript { _ = listener.value.call(withArguments: [allowed]) }
            }
        }
        object.setObject(canOfferAnswer, forKeyedSubscript: "canOfferAnswer" as NSString)
        object.setObject(systemRings, forKeyedSubscript: "systemRings" as NSString)
        object.setObject(VoiceSession.canShareScreen, forKeyedSubscript: "canShareScreen" as NSString)
        return object
    }
}

/// Whether the system rings for the app's DM calls (CallKit, from a VoIP push); where it does not,
/// the app's own card rings.
private var systemRings: Bool { CallCenter.isAvailable }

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
