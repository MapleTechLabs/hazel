import AVFoundation
import CallKit
import HazelContracts
import UIKit
import os

/// The app's call as the system's own: CallKit shows it on the lock screen, in the Dynamic Island
/// and in Recents, routes it to AirPods and CarPlay, and owns the audio session (`CallAudio.owner`
/// `.callKit`: the provider's `didActivate` / `didDeactivate` start and stop LiveKit's engine).
///
/// The script still owns the call's life (`script/voice.ts`: `voice.join`, the heartbeats, leaving);
/// this mirrors it. A call the app starts (`VoiceBridge.connect`) is a `CXStartCallAction`; leaving
/// is a `CXEndCallAction`; a call that drops is reported ended. What the user does in the system's
/// call screen goes back through the script as if pressed in the app: hanging up asks the call to
/// leave (`onHungUp`, `__hazel.leaveCall`) and ends the session with reason `ended`, and the mute
/// button asks the script (`VoiceSession.ask`), which decides as for its own button (unmuting while
/// deafened undeafens too).
///
/// A DM call rings the phone by a VoIP push (`VoipPushes`, the API's `push.sendCall`): it is reported
/// at once (`ring`), as iOS requires of every VoIP push, and answering it joins the call through the
/// script (`onAnswer`, `__hazel.joinCall`); the script's `connect` then takes the answered call over
/// instead of starting one. A second push stops the ring when the call ends or is answered on
/// another device (`ringEnded`); unanswered, it stops by itself when the ring's time is up.
///
/// Where CallKit may not be used (China mainland) or refuses a call, the app keeps the session
/// itself (`CallAudio.takeOver`), as before CallKit.
@MainActor
final class CallCenter: NSObject {
    static let shared = CallCenter()
    nonisolated static let log = Logger(subsystem: "sh.hazel.app", category: "callkit")

    /// The call CallKit knows now.
    struct Call {
        let id: UUID
        let channelId: String
        let name: String
        /// Started here (an answered ring is not).
        var isOutgoing = true
        /// An answered ring whose session the script has not started yet.
        var awaitsSession = false
        var isConnected = false
    }

    /// A call ringing here, not answered yet. `startedAt` (epoch ms) names the call in its pushes.
    struct Ring {
        let id: UUID
        let channelId: String
        let name: String
        let startedAt: Double
        var identity: RingIdentity { RingIdentity(channelId: channelId, startedAt: startedAt) }
    }

    /// How long a DM call rings (`DM_CALL_RING_MS`, `packages/domain/src/rpc/voice.ts`).
    static let ringSeconds = RingIdentity.lifetimeSeconds
    /// How long an answered ring waits for the script to join it (a cold start signs in first).
    static let answerSeconds = 30.0

    /// Answering a ring: the script joins `channelId`'s call, titled `name` (`AppModel`).
    var onAnswer: (@MainActor (_ channelId: String, _ name: String) -> Void)?
    /// The app's call hung up in the system's call screen (or reset by CallKit): the script's call
    /// leaves it, joined or still joining (`__hazel.leaveCall`).
    var onHungUp: (@MainActor (_ channelId: String) -> Void)?

    /// CallKit is not allowed for apps in China mainland: there the call stays in the app. Nor on the
    /// simulator, whose CallKit takes a call and resets moments later, which would hang it up.
    nonisolated static var isAvailable: Bool {
        #if targetEnvironment(simulator)
        return false
        #else
        return Locale.current.region?.identifier != "CN"
        #endif
    }

    private let provider: CXProvider
    private let controller = CXCallController()
    private(set) var call: Call?
    private(set) var ringing: Ring?
    private var reports = RingReports()
    private var failedRing: Ring?

    /// Never replace a system policy decision with another ringtone. The one
    /// eligible failure is an unprovisioned provider in the foreground. The
    /// signed-in script also checks that the same DM is still ringing.
    func canOfferAnswer(channelId: String, startedAt: Double) -> Bool {
        guard let ring = failedRing, ringing == nil, ring.channelId == channelId, ring.startedAt == startedAt,
              Date().timeIntervalSince1970 * 1000 < startedAt + Self.ringSeconds * 1000 else { return false }
        return UIApplication.shared.applicationState == .active
    }

    func forgetPresentation() {
        reports = RingReports()
        failedRing = nil
    }
    /// Stops the ring when its time is up, or an answered call the script never joined.
    private var deadline: Task<Void, Never>?
    /// The mic state CallKit was last told (muted or deafened here), so its echo of the app's own
    /// change is not taken for the user's press in the system's call screen.
    private var micOff = false
    /// The mute values the app asked CallKit for whose echo has not come back: an echo is the app's
    /// own change, anything else is the user's press in the system's call screen.
    private var pendingEchoes: [Bool] = []

    override private init() {
        let configuration = CXProviderConfiguration()
        configuration.supportsVideo = false
        configuration.maximumCallGroups = 1
        configuration.maximumCallsPerCallGroup = 1
        configuration.supportedHandleTypes = [.generic]
        configuration.includesCallsInRecents = true
        configuration.ringtoneSound = "ring.caf"
        // The mark on the system's call screen (its app button) and in Recents: a template, of which
        // only the alpha counts. Without one the system draws the app icon on a black square.
        if let url = Bundle.main.url(forResource: "CallIcon", withExtension: "png") {
            configuration.iconTemplateImageData = try? Data(contentsOf: url)
        }
        provider = CXProvider(configuration: configuration)
        super.init()
        // On the main queue: every callback below runs on the main actor.
        provider.setDelegate(self, queue: nil)
    }

    /// The app starts a call in `channelId` (titled `name`): CallKit shows it and takes the session.
    /// An answered ring in `channelId` is that call: it is taken over, not started again. Any other
    /// call CallKit holds ends first.
    func start(channelId: String, name: String, micOff: Bool) {
        guard Self.isAvailable else { return }
        if var call, call.awaitsSession, call.channelId == channelId {
            call.awaitsSession = false
            self.call = call
            deadline?.cancel()
            micChanged(off: micOff)
            return
        }
        endCall()
        let id = UUID()
        call = Call(id: id, channelId: channelId, name: name)
        self.micOff = micOff
        pendingEchoes = []
        CallAudio.owner = .callKit
        let action = CXStartCallAction(call: id, handle: CXHandle(type: .generic, value: channelId))
        action.contactIdentifier = name
        controller.request(CXTransaction(action: action)) { error in
            Task { @MainActor in CallCenter.shared.started(id, error: error) }
        }
    }

    private func started(_ id: UUID, error: (any Error)?) {
        guard call?.id == id else { return }
        guard let error else {
            // The mic as it is now: it may have changed while the start was out.
            if self.micOff { requestMute(id, true) }
            return
        }
        // Another app's call, or no CallKit here (the simulator): the call goes on in the app.
        Self.log.error("[callkit] start refused: \(error.localizedDescription, privacy: .public)")
        call = nil
        pendingEchoes = []
        CallAudio.takeOver()
    }

    /// The call's room connected: the system's timer starts.
    func connected() {
        guard var call, !call.isConnected else { return }
        call.isConnected = true
        self.call = call
        if call.isOutgoing { provider.reportOutgoingCall(with: call.id, connectedAt: nil) }
    }

    /// The app left the call (or replaced it, or signed out): CallKit ends it too.
    func endCall() {
        guard let call else { return }
        self.call = nil
        pendingEchoes = []
        CallAudio.owner = .app
        let id = call.id
        request(CXEndCallAction(call: id)) {
            // Refused (the system already ended it): reported, so the system never keeps it.
            CallCenter.shared.provider.reportCall(with: id, endedAt: nil, reason: .remoteEnded)
        }
    }

    /// The call ended under the app (`failed`, `lost`, `removed`): the system's screen ends with it.
    func dropped(reason: String) {
        guard let call else { return }
        self.call = nil
        pendingEchoes = []
        CallAudio.owner = .app
        provider.reportCall(with: call.id, endedAt: nil, reason: reason == "failed" ? .failed : .remoteEnded)
    }

    // MARK: ringing

    /// A VoIP push rang for `channelId`'s call: the system's incoming call screen, now. `done` runs
    /// once CallKit has it (PushKit's completion).
    func ring(channelId: String, startedAt: Double, name: String, done: @escaping @MainActor () -> Void) {
        // A resent push for the ring already showing, or for the call already answered here.
        if ringing.map({ $0.channelId == channelId && $0.startedAt == startedAt }) == true
            || (call?.channelId == channelId && call?.isOutgoing == false) {
            return reportEnded(done: done)
        }
        guard Self.isAvailable, Date().timeIntervalSince1970 * 1000 < startedAt + Self.ringSeconds * 1000 else {
            return reportEnded(done: done)
        }
        let id = UUID()
        let next = Ring(id: id, channelId: channelId, name: name, startedAt: startedAt)
        reports.begin(id, for: next.identity)
        failedRing = nil
        let update = Self.update(channelId: channelId, name: name)
        provider.reportNewIncomingCall(with: id, update: update) { error in
            Task { @MainActor in
                let center = CallCenter.shared
                defer { done() }
                let result: RingReports.Result
                if let error {
                    let failure = error as NSError
                    let unprovisioned = failure.domain == CXErrorDomainIncomingCall
                        && failure.code == CXErrorCodeIncomingCallError.unentitled.rawValue
                    result = unprovisioned ? .unentitled : .refused
                    CallCenter.log.log("[callkit] presentation refused, code \(failure.code, privacy: .public)")
                } else {
                    result = .accepted
                }
                switch center.reports.finish(id, result) {
                case .show: center.replaceRing(next)
                case .fallback: center.failedRing = next
                case .discard:
                    if error == nil { center.provider.reportCall(with: id, endedAt: nil, reason: .remoteEnded) }
                }
            }
        }
    }

    private func replaceRing(_ ring: Ring) {
        if let old = ringing { provider.reportCall(with: old.id, endedAt: nil, reason: .remoteEnded) }
        ringing = ring
        let left = ring.startedAt / 1000 + Self.ringSeconds - Date().timeIntervalSince1970
        deadline?.cancel()
        deadline = Task { [id = ring.id] in
            try? await Task.sleep(for: .seconds(max(0, left)))
            guard !Task.isCancelled else { return }
            CallCenter.shared.ringTimedOut(id)
        }
    }

    private func ringTimedOut(_ id: UUID) {
        guard ringing?.id == id else { return }
        ringing = nil
        provider.reportCall(with: id, endedAt: nil, reason: .unanswered)
    }

    /// A VoIP push said `channelId`'s call stopped ringing (`ended`, or `answered` on another device).
    func ringEnded(channelId: String, startedAt: Double, originalStart: Bool, reason: String,
                   done: @escaping @MainActor () -> Void) {
        let end = RingIdentity(channelId: channelId, startedAt: startedAt)
        if failedRing?.identity.ended(by: end, originalStart: originalStart) == true { failedRing = nil }
        if reports.identity?.ended(by: end, originalStart: originalStart) == true { reports = RingReports() }
        guard let ring = ringing, ring.identity.ended(by: end, originalStart: originalStart) else {
            // Nothing rings for it (answered here, already over): iOS still wants a call for the push.
            return reportEnded(done: done)
        }
        ringing = nil
        deadline?.cancel()
        provider.reportCall(with: ring.id, endedAt: nil, reason: reason == "answered" ? .answeredElsewhere : .remoteEnded)
        done()
    }

    /// A VoIP push with no ring to show (signed out, a stale or repeated push): iOS ends an app that
    /// does not report a call for each one, so this reports one and ends it at once.
    func reportEnded(done: @escaping @MainActor () -> Void) {
        let id = UUID()
        provider.reportNewIncomingCall(with: id, update: Self.update(channelId: "", name: "Hazel")) { _ in
            Task { @MainActor in
                CallCenter.shared.provider.reportCall(with: id, endedAt: nil, reason: .remoteEnded)
                done()
            }
        }
    }

    private static func update(channelId: String, name: String) -> CXCallUpdate {
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: channelId)
        update.localizedCallerName = name
        update.hasVideo = false
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        return update
    }

    /// The mic went on or off in the app: the system's mute button follows.
    func micChanged(off: Bool) {
        guard let call, off != micOff else { return }
        micOff = off
        requestMute(call.id, off)
    }

    private func requestMute(_ id: UUID, _ muted: Bool) {
        pendingEchoes.append(muted)
        // Refused, no echo comes back for it.
        request(CXSetMutedCallAction(call: id, muted: muted)) { CallCenter.shared.forgetEcho(muted) }
    }

    private func forgetEcho(_ muted: Bool) {
        if let index = pendingEchoes.firstIndex(of: muted) { pendingEchoes.remove(at: index) }
    }

    /// An answered ring the script never joined (signed out, no network): the call fails.
    private func answerTimedOut(_ id: UUID) {
        guard let call, call.id == id, call.awaitsSession else { return }
        CallCenter.log.error("[callkit] answered call never joined")
        dropped(reason: "failed")
    }

    private func request(_ action: CXCallAction, refused: (@MainActor @Sendable () -> Void)? = nil) {
        let name = String(describing: type(of: action))
        controller.request(CXTransaction(action: action)) { error in
            guard let error else { return }
            CallCenter.log.error("[callkit] \(name, privacy: .public) refused: \(error.localizedDescription, privacy: .public)")
            if let refused { Task { @MainActor in refused() } }
        }
    }
}

/// On the main queue (`setDelegate(_:queue: nil)`), so on the main actor.
extension CallCenter: @preconcurrency CXProviderDelegate {
    func providerDidReset(_ provider: CXProvider) {
        forgetPresentation()
        ringing = nil
        deadline?.cancel()
        guard let ended = call else { return }
        Self.log.error("[callkit] provider reset: the call is hung up")
        onHungUp?(ended.channelId)
        call = nil
        pendingEchoes = []
        CallAudio.owner = .app
        VoiceBridge.systemHungUp()
    }

    func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
        guard let call, call.id == action.callUUID else { return action.fail() }
        // Set up before the system activates the session for the call.
        do { try CallAudio.configure() } catch {
            CallCenter.log.error("[callkit] session not configured: \(error.localizedDescription, privacy: .public)")
        }
        provider.reportOutgoingCall(with: call.id, startedConnectingAt: nil)
        provider.reportCall(with: call.id, updated: Self.update(channelId: call.channelId, name: call.name))
        action.fulfill()
    }

    /// The ring answered (on the lock screen, the banner, or after ending another call): the script
    /// joins the call, and its `connect` takes this one over (`start`).
    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        guard let ring = ringing, ring.id == action.callUUID else { return action.fail() }
        ringing = nil
        call = Call(id: ring.id, channelId: ring.channelId, name: ring.name, isOutgoing: false, awaitsSession: true)
        micOff = false
        pendingEchoes = []
        CallAudio.owner = .callKit
        do { try CallAudio.configure() } catch {
            CallCenter.log.error("[callkit] session not configured: \(error.localizedDescription, privacy: .public)")
        }
        deadline?.cancel()
        deadline = Task { [id = ring.id] in
            try? await Task.sleep(for: .seconds(Self.answerSeconds))
            guard !Task.isCancelled else { return }
            CallCenter.shared.answerTimedOut(id)
        }
        onAnswer?(ring.channelId, ring.name)
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        // The app's own leave has already ended the session; anything else is the system's
        // call screen hanging up.
        if let ended = call, ended.id == action.callUUID {
            // The script's call leaves, joined or still joining an answered ring.
            onHungUp?(ended.channelId)
            call = nil
            pendingEchoes = []
            CallAudio.owner = .app
            deadline?.cancel()
            VoiceBridge.systemHungUp()
        } else if ringing?.id == action.callUUID {
            // Declined: the caller's call goes on; it stops ringing here.
            ringing = nil
            deadline?.cancel()
        }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        if call?.id == action.callUUID {
            if let index = pendingEchoes.firstIndex(of: action.isMuted) {
                pendingEchoes.remove(at: index)
            } else if action.isMuted != micOff {
                micOff = action.isMuted
                VoiceBridge.systemAsked(action.isMuted ? "mute" : "unmute")
            }
        }
        action.fulfill()
    }

    /// A call is never held (`supportsHolding` is off): the system offers to end it instead.
    func provider(_ provider: CXProvider, perform action: CXSetHeldCallAction) {
        action.fail()
    }

    func provider(_ provider: CXProvider, timedOutPerforming action: CXAction) {
        action.fulfill()
    }

    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        CallAudio.systemActivated()
    }

    func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        CallAudio.systemDeactivated()
    }
}
