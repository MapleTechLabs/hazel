import AVFoundation
import Foundation
import LiveKit
import os

/// One voice call on LiveKit, as the web's `voice/livekit/room.ts` runs it: joins the room with `voice.join`'s
/// credentials, publishes the mic, plays everyone else, and reports the call as a `Snapshot` on every
/// change (who is in it, who speaks, the phase, the outputs). The script (`script/voice.ts`) owns the
/// call's life (heartbeats, leaving); this only carries the media. The audio session is `CallAudio`'s.
@MainActor
final class VoiceSession {
    /// What the script is told, as JSON (`script/voice.ts` `NativeSnapshot`).
    struct Snapshot: Encodable {
        /// `connecting`, `connected`, `reconnecting` or `disconnected`.
        var phase: String
        /// Why it is `disconnected`: `left` (asked here), `ended` (hung up in the system's call
        /// screen), `failed` (never connected), `lost`, `removed`.
        var reason: String?
        var peers: [Peer]
        var outputs: [CallAudio.Output]
        var output: String?
        /// The system would not give the mic (the call goes on, listening only).
        var micDenied: Bool
        /// How LiveKit rates this client's connection (`excellent`, `good`, `poor`, `lost`,
        /// `unknown`), as the web's `VoiceQuality`.
        var quality: String
        /// What the system's call screen asked (`mute`, `unmute`): the script decides, as for its
        /// own buttons, and sets the mic back here. Only on the snapshot that carries the ask.
        var ask: String?
    }

    struct Peer: Encodable {
        let id: String
        let name: String
        let avatarUrl: String?
        let isSelf: Bool
        let isMuted: Bool
        let isDeafened: Bool
        let isSpeaking: Bool
    }

    /// Tells the others what LiveKit does not carry: that this client is deafened (`room.ts`).
    nonisolated static let stateTopic = "hazel.voice.state"

    private let room: Room
    private let report: @MainActor (Snapshot) -> Void
    private var isMuted: Bool
    private var isDeafened: Bool
    private var micDenied = false
    private var phase = "connecting"
    private var reason: String?
    private var deafenedPeers = Set<String>()
    /// How loud each peer plays here, by identity (0 is silent, 1 as sent); 1 without one.
    private var volumes: [String: Double] = [:]
    private var delegate: Delegate?
    private var pending = false

    /// The mic is off (muted or deafened): what the system's call screen shows.
    var isMicOff: Bool { isMuted || isDeafened }

    init(muted: Bool, deafened: Bool, report: @escaping @MainActor (Snapshot) -> Void) {
        isMuted = muted
        isDeafened = deafened
        self.report = report
        room = Room(
            connectOptions: ConnectOptions(autoSubscribe: true),
            roomOptions: RoomOptions(
                defaultAudioCaptureOptions: AudioCaptureOptions(
                    echoCancellation: true, autoGainControl: true, noiseSuppression: true, highpassFilter: true
                ),
                adaptiveStream: true,
                dynacast: true
            )
        )
        let delegate = Delegate(session: self)
        self.delegate = delegate
        room.add(delegate: delegate)
        CallAudio.onRouteChange = { [weak self] in self?.changed() }
    }

    func connect(url: String, token: String) {
        changed()
        Task {
            micDenied = !(await AVAudioApplication.requestRecordPermission())
            // Left while the system asked for the mic: nothing to start.
            guard phase != "disconnected" else { return }
            do {
                try CallAudio.begin()
                try await room.connect(url: url, token: token)
                // Left while it connected: the room goes again, and the session stays ended.
                guard phase != "disconnected" else { return await room.disconnect() }
                phase = "connected"
                changed()
                try await applyMic()
                await tell()
            } catch {
                CallAudio.log.error("[voice] connect failed: \(error.localizedDescription, privacy: .public)")
                guard phase != "disconnected" else { return }
                finish(reason: phase == "connecting" ? "failed" : "lost")
                await room.disconnect()
            }
        }
    }

    func setMuted(_ muted: Bool) {
        isMuted = muted
        Task {
            try? await applyMic()
            changed()
        }
    }

    func setDeafened(_ deafened: Bool) {
        isDeafened = deafened
        applyVolumes()
        Task {
            try? await applyMic()
            await tell()
            changed()
        }
    }

    func setOutput(_ id: String) {
        CallAudio.select(output: id)
    }

    /// How loud `identity` plays here; nobody else hears a difference.
    func setVolume(_ volume: Double, of identity: String) {
        volumes[identity] = max(0, min(1, volume))
        applyVolumes()
    }

    /// Leaves the room; the snapshot says why (`left`, or `ended` from the system's call screen).
    func disconnect(reason: String = "left") {
        guard phase != "disconnected" else { return }
        finish(reason: reason)
        Task { await room.disconnect() }
    }

    /// Passes the system's ask (`mute`, `unmute`) to the script, now.
    func ask(_ what: String) {
        guard phase != "disconnected" else { return }
        flush(ask: what)
    }

    // MARK: inside

    /// The mic is on when neither muted nor deafened, and the system gave it.
    private func applyMic() async throws {
        guard phase == "connected" || phase == "reconnecting" else { return }
        _ = try await room.localParticipant.setMicrophone(enabled: !isMuted && !isDeafened && !micDenied)
    }

    /// Each peer at their volume here; deafened, nobody plays.
    private func applyVolumes() {
        for participant in room.remoteParticipants.values {
            let volume = self.volume(of: participant.identity?.stringValue)
            for publication in participant.audioTracks {
                (publication.track as? RemoteAudioTrack)?.volume = volume
            }
        }
    }

    private func volume(of identity: String?) -> Double {
        isDeafened ? 0 : identity.flatMap { volumes[$0] } ?? 1
    }

    /// Sends this client's deafened state to `to` (everyone when empty).
    private func tell(to: [Participant.Identity] = []) async {
        guard phase == "connected",
              let data = try? JSONEncoder().encode(["deafened": isDeafened]) else { return }
        try? await room.localParticipant.publish(
            data: data,
            options: DataPublishOptions(destinationIdentities: to, topic: Self.stateTopic, reliable: true)
        )
    }

    private func finish(reason: String) {
        phase = "disconnected"
        self.reason = reason
        CallAudio.onRouteChange = nil
        CallAudio.end()
        flush()
    }

    /// Reports on the next turn, once for a burst of events.
    fileprivate func changed() {
        guard !pending, phase != "disconnected" else { return }
        pending = true
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.pending = false
                guard self.phase != "disconnected" else { return }
                self.flush()
            }
        }
    }

    private func flush(ask: String? = nil) {
        report(Snapshot(
            phase: phase,
            reason: reason,
            peers: phase == "connecting" ? [] : peers(),
            outputs: CallAudio.isInCall ? CallAudio.outputs : [],
            output: CallAudio.isInCall ? CallAudio.currentOutput : nil,
            micDenied: micDenied,
            quality: Self.quality(room.localParticipant.connectionQuality),
            ask: ask
        ))
    }

    private func peers() -> [Peer] {
        let local = room.localParticipant
        let me = Peer(
            id: local.identity?.stringValue ?? "",
            name: local.name ?? local.identity?.stringValue ?? "You",
            avatarUrl: Self.avatar(local.metadata),
            isSelf: true,
            isMuted: isMuted || isDeafened || micDenied,
            isDeafened: isDeafened,
            isSpeaking: local.isSpeaking
        )
        let others = room.remoteParticipants.values.map { participant in
            let id = participant.identity?.stringValue ?? ""
            return Peer(
                id: id,
                name: participant.name.flatMap { $0.isEmpty ? nil : $0 } ?? id,
                avatarUrl: Self.avatar(participant.metadata),
                isSelf: false,
                isMuted: !participant.isMicrophoneEnabled(),
                isDeafened: deafenedPeers.contains(id),
                isSpeaking: participant.isSpeaking
            )
        }
        // In the order they joined, as the web lists them.
        return [me] + others.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    private static func quality(_ quality: ConnectionQuality) -> String {
        switch quality {
        case .excellent: "excellent"
        case .good: "good"
        case .poor: "poor"
        case .lost: "lost"
        default: "unknown"
        }
    }

    /// The avatar `voice.join` put in the token's metadata (`{ avatarUrl }`).
    private static func avatar(_ metadata: String?) -> String? {
        guard let data = metadata?.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return object["avatarUrl"] as? String
    }

    // MARK: events

    fileprivate func reconnecting() {
        guard phase == "connected" else { return }
        phase = "reconnecting"
        changed()
    }

    fileprivate func reconnected() {
        guard phase == "reconnecting" else { return }
        phase = "connected"
        changed()
        Task { await tell() }
    }

    fileprivate func dropped(_ error: LiveKitError?) {
        // A leave asked for here already said so; anything else ended the call under us.
        guard phase != "disconnected", phase != "connecting" else { return }
        finish(reason: error?.type == .participantRemoved ? "removed" : "lost")
    }

    fileprivate func joined(_ identity: Participant.Identity?) {
        changed()
        // A newcomer learns this client is deafened, as the others did.
        if isDeafened, let identity { Task { await tell(to: [identity]) } }
    }

    fileprivate func left(_ identity: String) {
        deafenedPeers.remove(identity)
        changed()
    }

    fileprivate func subscribed(_ track: Track?, of identity: String?) {
        (track as? RemoteAudioTrack)?.volume = volume(of: identity)
        changed()
    }

    fileprivate func received(_ data: Data, from identity: String?) {
        guard let identity,
              let state = try? JSONDecoder().decode([String: Bool].self, from: data),
              let deafened = state["deafened"] else { return }
        if deafened { deafenedPeers.insert(identity) } else { deafenedPeers.remove(identity) }
        changed()
    }
}

/// LiveKit's callbacks, on its own queues, handed to the session on the main actor.
private final class Delegate: NSObject, RoomDelegate, @unchecked Sendable {
    weak var session: VoiceSession?

    @MainActor init(session: VoiceSession) { self.session = session }

    private func main(_ block: @escaping @MainActor @Sendable (VoiceSession) -> Void) {
        Task { @MainActor [weak self] in
            if let session = self?.session { block(session) }
        }
    }

    func roomIsReconnecting(_: Room) { main { $0.reconnecting() } }
    func roomDidReconnect(_: Room) { main { $0.reconnected() } }
    func room(_: Room, didDisconnectWithError error: LiveKitError?) { main { $0.dropped(error) } }
    func room(_: Room, participantDidConnect participant: RemoteParticipant) {
        let identity = participant.identity
        main { $0.joined(identity) }
    }
    func room(_: Room, participantDidDisconnect participant: RemoteParticipant) {
        let identity = participant.identity?.stringValue ?? ""
        main { $0.left(identity) }
    }
    func room(_: Room, didUpdateSpeakingParticipants _: [Participant]) { main { $0.changed() } }
    func room(_: Room, participant _: Participant, didUpdateConnectionQuality _: ConnectionQuality) {
        main { $0.changed() }
    }
    func room(_: Room, participant _: Participant, didUpdateName _: String) { main { $0.changed() } }
    func room(_: Room, participant _: Participant, didUpdateMetadata _: String?) { main { $0.changed() } }
    func room(_: Room, participant _: Participant, trackPublication _: TrackPublication, didUpdateIsMuted _: Bool) {
        main { $0.changed() }
    }
    func room(_: Room, participant _: RemoteParticipant, didPublishTrack _: RemoteTrackPublication) {
        main { $0.changed() }
    }
    func room(_: Room, participant _: RemoteParticipant, didUnpublishTrack _: RemoteTrackPublication) {
        main { $0.changed() }
    }
    func room(_: Room, participant _: LocalParticipant, didPublishTrack _: LocalTrackPublication) {
        main { $0.changed() }
    }
    func room(_: Room, participant: RemoteParticipant, didSubscribeTrack publication: RemoteTrackPublication) {
        let track = publication.track
        let identity = participant.identity?.stringValue
        main { $0.subscribed(track, of: identity) }
    }
    func room(
        _: Room, participant: RemoteParticipant?, didReceiveData data: Data, forTopic topic: String,
        encryptionType _: EncryptionType
    ) {
        guard topic == VoiceSession.stateTopic else { return }
        let identity = participant?.identity?.stringValue
        main { $0.received(data, from: identity) }
    }
}
