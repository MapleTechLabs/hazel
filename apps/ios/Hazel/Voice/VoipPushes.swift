import Foundation
import os
import PushKit

/// VoIP pushes (PushKit): how a DM call rings this phone with the system's call screen, even with
/// the app not running. Registered at launch (`AppDelegate`), so a push that launches the app is
/// delivered to it. The token goes to the API with the phone's APNs token (`pushDevice.register`'s
/// `voipToken`, `PushCenter`); a phone without one is rung by a regular push instead.
///
/// The API sends two kinds (`apps/backend/src/worker/objects/user/call-ring.ts`), both
/// `{ aps: {}, hazel: { kind, channelId, startedAt, … } }`:
/// - `call`: ring (`title` is who calls), reported to CallKit at once (`CallCenter.ring`).
/// - `callEnded`: stop that ring (`reason` `ended`, or `answered` on another device).
///
/// iOS ends an app that does not report a call to CallKit for every VoIP push, so even a push that
/// rings nothing (signed out, already over, unreadable) reports one and ends it.
@MainActor
final class VoipPushes: NSObject {
    static let shared = VoipPushes()
    static let log = Logger(subsystem: "sh.hazel.app", category: "voip")

    private var registry: PKPushRegistry?
    /// This phone's VoIP token, hex, once PushKit has handed it.
    private(set) var token: String?

    func start() {
        // Without CallKit (China mainland) a VoIP push could only be reported and ended: no token, so
        // the API rings this phone with its regular push instead.
        guard registry == nil, CallCenter.isAvailable else { return }
        let registry = PKPushRegistry(queue: .main)
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
        self.registry = registry
    }

    /// A push's payload, by kind; anything else reports an ended call.
    func receive(_ payload: [AnyHashable: Any], done: @escaping @MainActor () -> Void) {
        let hazel = payload["hazel"] as? [String: Any]
        let channelId = hazel?["channelId"] as? String
        let startedAt = (hazel?["startedAt"] as? NSNumber)?.doubleValue
        guard PushAccount.current != nil, let hazel, let channelId, let startedAt, startedAt.isFinite else {
            Self.log.log("[voip] push with no ring")
            return CallCenter.shared.reportEnded(done: done)
        }
        switch hazel["kind"] as? String {
        case "call":
            let name = (hazel["title"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Hazel"
            CallCenter.shared.ring(channelId: channelId, startedAt: startedAt, name: name, done: done)
        case "callEnded":
            let reason = hazel["reason"] as? String ?? "ended"
            CallCenter.shared.ringEnded(channelId: channelId, startedAt: startedAt,
                                        originalStart: hazel["originalStart"] != nil, reason: reason, done: done)
        default:
            CallCenter.shared.reportEnded(done: done)
        }
    }
}

extension VoipPushes: @preconcurrency PKPushRegistryDelegate {
    func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
        let token = credentials.token.map { String(format: "%02x", $0) }.joined()
        guard token != self.token else { return }
        self.token = token
        Self.log.log("[voip] token \(token.prefix(8), privacy: .public)…")
        PushCenter.shared.voipTokenChanged()
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        token = nil
        PushCenter.shared.voipTokenChanged()
    }

    func pushRegistry(
        _ registry: PKPushRegistry,
        didReceiveIncomingPushWith payload: PKPushPayload,
        for type: PKPushType,
        completion: @escaping () -> Void
    ) {
        // PushKit's completion, called once, on the main queue it delivered on.
        nonisolated(unsafe) let completion = completion
        receive(payload.dictionaryPayload) { completion() }
    }
}

#if DEBUG
extension VoipPushes {
    /// A push built from a debug link's query (`HazelApp`): `startedAt` defaults to now.
    static func debugReceive(_ url: URL) {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        var hazel: [String: Any] = [:]
        for item in items { hazel[item.name] = item.value ?? "" }
        let startedAt = (hazel["startedAt"] as? String).flatMap(Double.init) ?? Date().timeIntervalSince1970 * 1000
        hazel["startedAt"] = NSNumber(value: startedAt)
        log.log("[voip] debug push \(hazel["kind"] as? String ?? "", privacy: .public) startedAt=\(Int64(startedAt))")
        // `kind=answer`: what answering a ring does next (the simulator has no CallKit to ring).
        if hazel["kind"] as? String == "answer", let channelId = hazel["channelId"] as? String {
            return CallCenter.shared.onAnswer?(channelId, hazel["title"] as? String ?? "Call") ?? ()
        }
        shared.receive(["aps": [:], "hazel": hazel]) {}
    }
}
#endif
