import AVFoundation
import CallKit
import os

/// The app's call as the system's own: CallKit shows it on the lock screen, in the Dynamic Island
/// and in Recents, routes it to AirPods and CarPlay, and owns the audio session (`CallAudio.owner`
/// `.callKit`: the provider's `didActivate` / `didDeactivate` start and stop LiveKit's engine).
///
/// The script still owns the call's life (`script/voice.ts`: `voice.join`, the heartbeats, leaving);
/// this mirrors it. A call the app starts (`VoiceBridge.connect`) is a `CXStartCallAction`; leaving
/// is a `CXEndCallAction`; a call that drops is reported ended. What the user does in the system's
/// call screen goes back through the script as if pressed in the app: hanging up ends the session
/// with reason `ended`, and the mute button asks the script (`VoiceSession.ask`), which decides as
/// for its own button (unmuting while deafened undeafens too).
///
/// Where CallKit may not be used (China mainland) or refuses a call, the app keeps the session
/// itself (`CallAudio.takeOver`), as before CallKit.
@MainActor
final class CallCenter: NSObject {
    static let shared = CallCenter()
    static let log = Logger(subsystem: "sh.hazel.app", category: "callkit")

    /// The call CallKit knows now.
    struct Call {
        let id: UUID
        let channelId: String
        let name: String
        var isConnected = false
    }

    /// CallKit is not allowed for apps in China mainland: there the call stays in the app.
    static var isAvailable: Bool { Locale.current.region?.identifier != "CN" }

    private let provider: CXProvider
    private let controller = CXCallController()
    private(set) var call: Call?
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
        provider = CXProvider(configuration: configuration)
        super.init()
        // On the main queue: every callback below runs on the main actor.
        provider.setDelegate(self, queue: nil)
    }

    /// The app starts a call in `channelId` (titled `name`): CallKit shows it and takes the session.
    func start(channelId: String, name: String, micOff: Bool) {
        guard Self.isAvailable else { return }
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
        provider.reportOutgoingCall(with: call.id, connectedAt: nil)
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
        guard call != nil else { return }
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
        let update = CXCallUpdate()
        update.remoteHandle = action.handle
        update.localizedCallerName = call.name
        update.hasVideo = false
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        provider.reportCall(with: call.id, updated: update)
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        // The app's own leave has already ended the session; anything else is the system's
        // call screen hanging up.
        if call?.id == action.callUUID {
            call = nil
            pendingEchoes = []
            CallAudio.owner = .app
            VoiceBridge.systemHungUp()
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
