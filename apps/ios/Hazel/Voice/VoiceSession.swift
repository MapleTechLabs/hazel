import AVFoundation
import Foundation
import HazelContracts
import LiveKit
import os

/// One voice call on LiveKit, as the web's `voice/livekit/room.ts` runs it: joins the room with `voice.join`'s
/// credentials, publishes the mic, plays everyone else, and reports the call as a `Snapshot` on every
/// change (who is in it, who speaks, the phase, the outputs). The script (`script/voice.ts`) owns the
/// call's life (heartbeats, leaving); this only carries the media. The audio session is `CallAudio`'s.
///
/// A camera, the user's own or a peer's, and a peer's shared screen are pictures the peers carry by
/// id (`Peer.cameraTrack`, `screenTrack`, the track's sid); the tracks themselves are kept in
/// `VideoTracks` for the `CallVideo` extension to draw, as the web keeps them in `media.ts`.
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
        /// A camera or a screen share that would not start, on the snapshot after it only.
        var failure: Failure?
        var controlFailure: ControlFailure?
    }

    struct ControlFailure: Encodable {
        let control: String
        let isMuted: Bool
        let isDeafened: Bool
    }

    /// A camera or a screen share that would not start (`media`): `denied` (by the user), `missing`
    /// (none here), `failed`.
    struct Failure: Encodable {
        let media: String
        let reason: String
    }

    struct Peer: Encodable {
        let id: String
        let name: String
        let avatarUrl: String?
        let isSelf: Bool
        let isMuted: Bool
        let isDeafened: Bool
        let isSpeaking: Bool
        /// The picture's id in `VideoTracks`, while the camera is on.
        let cameraTrack: String?
        /// The shared screen's, while sharing.
        let screenTrack: String?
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
    /// The camera is wanted on, and which one.
    private var isCameraOn = false
    private var cameraPosition: AVCaptureDevice.Position = .front
    /// A camera that would not start, told on the next snapshot.
    private var failure: Failure?
    /// The last camera change: each waits for the one before, so "off" never lands inside a
    /// restart (LiveKit's restart stops then starts the capturer, and an "off" between the two
    /// would leave it capturing).
    private var cameraWork: Task<Void, Never>?
    /// The last turn threw: the capturer's options already name the side it failed to reach, so the
    /// same side picked again must try again rather than read as done.
    private var turnFailed = false

    private var publishingMic = false
    private var micGeneration = 0
    private var micWork: Task<Void, Never>?
    private var controlFailure: ControlFailure?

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
                reconcileMic()
                changed()
                // A camera turned on while joining starts now; one that will not is told.
                if isCameraOn { queueCamera { await self.reconcileCamera() } }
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
        reconcileMic()
    }

    func setDeafened(_ deafened: Bool) {
        isDeafened = deafened
        applyVolumes()
        reconcileMic()
    }

    /// Serialize SDK writes. While a call is starting the desired flags are consumed
    /// on connect. An old completion may not roll a newer decision back.
    private func reconcileMic() {
        guard phase == "connected" || phase == "reconnecting" else { return }
        micGeneration += 1
        publishingMic = true
        let generation = micGeneration
        let previous = micWork
        micWork = Task { [weak self] in
            await previous?.value
            guard let self, generation == micGeneration, phase != "disconnected" else { return }
            let off = isMuted || isDeafened || micDenied
            do {
                _ = try await room.localParticipant.setMicrophone(enabled: !off)
            } catch {
                CallAudio.log.error("[voice] microphone control refused")
            }
            guard generation == micGeneration, phase != "disconnected" else { return }
            publishingMic = false
            let actualOff = !room.localParticipant.isMicrophoneEnabled()
            if actualOff != off {
                isMuted = actualOff
                if !actualOff { isDeafened = false; applyVolumes() }
                controlFailure = ControlFailure(control: off ? "mute" : "unmute",
                                                isMuted: actualOff, isDeafened: isDeafened)
            }
            CallCenter.shared.micChanged(off: actualOff)
            changed()
            await tell()
        }
    }

    func setOutput(_ id: String) {
        CallAudio.select(output: id)
    }

    /// Turns the camera on or off. A camera the system will not give (denied, none on the device,
    /// one that fails to start) stays off and is told on the next snapshot.
    func setCamera(_ enabled: Bool) {
        isCameraOn = enabled
        queueCamera { await self.reconcileCamera() }
    }

    /// Runs `work` after every camera change asked for before it.
    private func queueCamera(_ work: @escaping @MainActor () async -> Void) {
        let previous = cameraWork
        cameraWork = Task { @MainActor in
            await previous?.value
            await work()
        }
    }

    /// The camera as wanted when this change's turn comes, not when it was asked: a tap on then off
    /// leaves it off whichever ran first.
    private func reconcileCamera() async {
        guard isCameraOn else {
            try? await applyCamera()
            return changed()
        }
        await startCamera()
    }

    /// Starts the camera, or says why not: the system's refusal first (`denied`, `missing`), else
    /// what LiveKit failed with. Both a tap and a camera turned on while joining come here.
    private func startCamera() async {
        if let reason = await Self.cameraRefusal() {
            return refuseCamera(reason)
        }
        do {
            try await applyCamera()
            changed()
        } catch {
            CallAudio.log.error("[voice] camera failed: \(error.localizedDescription, privacy: .public)")
            // It may have published before failing (the side picked meanwhile would not turn): off,
            // so the button reads off and the next press is a retry, not an "off".
            isCameraOn = false
            if room.localParticipant.firstCameraPublication != nil {
                _ = try? await room.localParticipant.setCamera(enabled: false)
            }
            refuseCamera((error as? LiveKitError)?.type == .deviceNotFound ? "missing" : "failed")
        }
    }

    /// Picks the front or back camera (`front`, `back`); a camera on now turns over.
    func setCameraPosition(_ position: String) {
        cameraPosition = position == "back" ? .back : .front
        queueCamera { await self.turnCamera() }
    }

    /// Turns a running camera to the side picked. One that is off, or wanted on but still muted
    /// (an "on" queued behind this turn), takes the side when it starts (`applyCamera` publishes it
    /// anew): turning a stopped capturer over would start it, and the unmute after would start it
    /// again, so "off" would leave it capturing.
    private func turnCamera() async {
        guard isCameraOn,
              let track = room.localParticipant.firstCameraPublication?.track as? LocalVideoTrack,
              track.trackState == .started, !track.isMuted,
              let capturer = track.capturer as? CameraCapturer,
              turnFailed || capturer.options.position != cameraPosition else { return }
        do {
            _ = try await capturer.set(cameraPosition: cameraPosition)
            turnFailed = false
        } catch {
            turnFailed = true
            CallAudio.log.error("[voice] camera not turned: \(error.localizedDescription, privacy: .public)")
        }
        changed()
    }

    /// Whether a screen can be shared here: the Broadcast extension is in the app and its App Group
    /// container is there (a build signed without the extension's profile leaves it out).
    nonisolated static var canShareScreen: Bool {
        guard ScreenShareCaptureOptions.defaultToBroadcastExtension,
              let plugIns = Bundle.main.builtInPlugInsURL else { return false }
        return FileManager.default.fileExists(atPath: plugIns.appendingPathComponent("Broadcast.appex").path)
    }

    /// Starts or stops sharing the screen. Starting shows the system's broadcast picker; the share is
    /// published once the user starts the broadcast there (LiveKit's `BroadcastManager`), and the
    /// snapshot's `screenTrack` says so. Stopping ends the broadcast, as the system's red pill would.
    func setScreenShare(_ enabled: Bool) {
        guard phase == "connected" || phase == "reconnecting" else { return }
        Task {
            if !enabled { BroadcastManager.shared.requestStop() }
            do { try await room.localParticipant.setScreenShare(enabled: enabled) } catch {
                CallAudio.log.error("[voice] screen share failed: \(error.localizedDescription, privacy: .public)")
                // The call says so ("Couldn't share your screen"), as it does for the camera.
                if enabled { failure = Failure(media: "screen", reason: "failed") }
            }
            changed()
        }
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

    /// The camera as wanted, once the room is joined; the camera asked for before then starts with it.
    private func applyCamera() async throws {
        guard phase == "connected" || phase == "reconnecting" else { return }
        let local = room.localParticipant
        // A camera turned off keeps its publication, and turning it on only unmutes it (the options
        // below are for a first one). One facing away from the side picked while it was off is
        // published anew instead: unmuting it would send the old side's frames first, and turning its
        // stopped capturer over would start it twice, so "off" would leave it capturing.
        if isCameraOn,
           let kept = local.firstCameraPublication as? LocalTrackPublication,
           let capturer = (kept.track as? LocalVideoTrack)?.capturer as? CameraCapturer,
           capturer.options.position != cameraPosition {
            try await local.unpublish(publication: kept)
        }
        try await local.setCamera(enabled: isCameraOn, captureOptions: CameraCaptureOptions(position: cameraPosition))
        // Started (or restarted on unmute) from its options, so on the side they name.
        if isCameraOn { turnFailed = false }
        // A side picked while the first one published (queued behind it, `turnCamera`, but checked
        // here too): turned over now that it runs, a balanced restart.
        if isCameraOn,
           let capturer = (local.firstCameraPublication?.track as? LocalVideoTrack)?.capturer as? CameraCapturer,
           capturer.options.position != cameraPosition {
            _ = try await capturer.set(cameraPosition: cameraPosition)
        }
    }

    private func refuseCamera(_ reason: String) {
        isCameraOn = false
        failure = Failure(media: "camera", reason: reason)
        changed()
    }

    /// Why the system will not give a camera now, asking the user the first time; nil when it will.
    private static func cameraRefusal() async -> String? {
        guard AVCaptureDevice.default(for: .video) != nil else { return "missing" }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return nil
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: .video) ? nil : "denied"
        default: return "denied"
        }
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
        micWork?.cancel()
        micGeneration += 1
        self.reason = reason
        CallAudio.onRouteChange = nil
        CallAudio.end()
        // A share ends with the call (hung up, removed or lost): the system's broadcast would go on
        // recording and sending the screen otherwise. Asking with none running does nothing.
        BroadcastManager.shared.requestStop()
        flush()
        VideoTracks.shared.keep([:])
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
        var pictures: [String: VideoTrack] = [:]
        let peers = phase == "connecting" ? [] : peers(keeping: &pictures)
        if phase != "disconnected" { VideoTracks.shared.keep(pictures) }
        // A snapshot for the system's ask is read for the ask alone: a failure waits for the next one.
        // A snapshot sent while joining is read for the call's start only (`voice.ts` `eventsOf`
        // drops its events): a failure waits for the next one.
        let tells = ask == nil && phase != "connecting"
        let failure = tells ? self.failure : nil
        let control = tells ? controlFailure : nil
        if tells { self.failure = nil; controlFailure = nil }
        report(Snapshot(
            phase: phase,
            reason: reason,
            peers: peers,
            outputs: CallAudio.isInCall ? CallAudio.outputs : [],
            output: CallAudio.isInCall ? CallAudio.currentOutput : nil,
            micDenied: micDenied,
            quality: Self.quality(room.localParticipant.connectionQuality),
            ask: ask,
            failure: failure, controlFailure: control
        ))
    }

    /// The track of `participant`'s `source` while it shows, kept in `pictures` under its id.
    private static func picture(
        of participant: Participant, _ source: Track.Source, keeping pictures: inout [String: VideoTrack]
    ) -> String? {
        guard let publication = participant.trackPublications.values.first(where: { $0.source == source }),
              !publication.isMuted,
              let track = publication.track as? VideoTrack,
              let sid = track.sid?.stringValue else { return nil }
        pictures[sid] = track
        return sid
    }

    private func peers(keeping pictures: inout [String: VideoTrack]) -> [Peer] {
        let local = room.localParticipant
        let me = Peer(
            id: local.identity?.stringValue ?? "",
            name: local.name ?? local.identity?.stringValue ?? "You",
            avatarUrl: Self.avatar(local.metadata),
            isSelf: true,
            isMuted: selfMicrophoneMuted(requestedOff: isMuted || isDeafened || micDenied,
                                         publishing: publishingMic, sdkEnabled: local.isMicrophoneEnabled()),
            isDeafened: isDeafened,
            isSpeaking: local.isSpeaking,
            cameraTrack: Self.picture(of: local, .camera, keeping: &pictures),
            screenTrack: Self.picture(of: local, .screenShareVideo, keeping: &pictures)
        )
        var others: [Peer] = []
        for participant in room.remoteParticipants.values {
            let id = participant.identity?.stringValue ?? ""
            others.append(Peer(
                id: id,
                name: participant.name.flatMap { $0.isEmpty ? nil : $0 } ?? id,
                avatarUrl: Self.avatar(participant.metadata),
                isSelf: false,
                isMuted: !participant.isMicrophoneEnabled(),
                isDeafened: deafenedPeers.contains(id),
                isSpeaking: participant.isSpeaking,
                cameraTrack: Self.picture(of: participant, .camera, keeping: &pictures),
                screenTrack: Self.picture(of: participant, .screenShareVideo, keeping: &pictures)
            ))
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
    func room(_: Room, participant _: LocalParticipant, didUnpublishTrack _: LocalTrackPublication) {
        main { $0.changed() }
    }
    func room(_: Room, participant _: RemoteParticipant, didUnsubscribeTrack _: RemoteTrackPublication) {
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
