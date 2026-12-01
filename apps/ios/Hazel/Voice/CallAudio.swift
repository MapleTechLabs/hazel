import AVFoundation
import LiveKit
import os

/// The one owner of the app's audio session while a call runs. LiveKit's own session handling is
/// off (`isAutomaticConfigurationEnabled = false`): this configures the session for voice chat
/// (`.playAndRecord`, `.voiceChat`, Bluetooth headsets), activates it, and lets LiveKit's audio
/// engine run only while it is active (`setEngineAvailability`).
///
/// Step 2 (CallKit) hands activation to the system: `CXProvider`'s `didActivate` / `didDeactivate`
/// call `systemActivated()` / `systemDeactivated()` instead of `begin()` activating it here, and
/// `owner` becomes `.callKit`. Nothing else in the app touches the session during a call
/// (`NotificationSounds` checks `isInCall` first).
@MainActor
enum CallAudio {
    static let log = Logger(subsystem: "sh.hazel.app", category: "voice")

    /// Who activates the session: the app itself, or (step 2) CallKit.
    enum Owner { case app, callKit }

    static var owner: Owner = .app
    /// A call holds the session (between `begin` and `end`).
    private(set) static var isInCall = false
    /// The user's choice of the loudspeaker over the receiver, for the built-in route.
    private(set) static var prefersSpeaker = true
    private static var observers: [NSObjectProtocol] = []
    /// Called on every route change (a headset in or out, a choice made), for the call to report.
    static var onRouteChange: (@MainActor () -> Void)?

    /// Called once at launch: LiveKit leaves the session to us, and its engine stays off until a call.
    static func prepare() {
        AudioManager.shared.audioSession.isAutomaticConfigurationEnabled = false
        try? AudioManager.shared.setEngineAvailability(.none)
    }

    /// A call starts: the session is set up for voice chat and, unless CallKit owns it, activated.
    static func begin() throws {
        guard !isInCall else { return }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP])
        isInCall = true
        observe()
        if owner == .app {
            try session.setActive(true)
            systemActivated()
        }
    }

    /// The session is active (by `begin`, or step 2's `provider(_:didActivate:)`): the engine may run.
    static func systemActivated() {
        applyRoute()
        do { try AudioManager.shared.setEngineAvailability(.default) } catch {
            log.error("[voice] engine not available: \(error.localizedDescription, privacy: .public)")
        }
    }

    /// The system took the session away (step 2's `didDeactivate`, or an interruption).
    static func systemDeactivated() {
        try? AudioManager.shared.setEngineAvailability(.none)
    }

    /// The call is over: the engine stops and the session goes, so other apps' audio comes back.
    static func end() {
        guard isInCall else { return }
        isInCall = false
        systemDeactivated()
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers = []
        guard owner == .app else { return }
        do {
            try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        } catch {
            log.error("[voice] session not deactivated: \(error.localizedDescription, privacy: .public)")
        }
    }

    // MARK: outputs

    /// Where the call can play: the loudspeaker, the receiver (no wired headset in), each Bluetooth
    /// headset, a wired headset.
    struct Output: Encodable, Equatable {
        let id: String
        let label: String
        let kind: String
    }

    static var outputs: [Output] {
        let session = AVAudioSession.sharedInstance()
        let inputs = session.availableInputs ?? []
        var list: [Output] = []
        let hasWired = inputs.contains { $0.portType == .headsetMic }
            || session.currentRoute.outputs.contains { $0.portType == .headphones }
        // A wired headset takes the receiver's place: iOS routes there instead.
        if !hasWired {
            list.append(Output(id: "receiver", label: "iPhone", kind: "receiver"))
        }
        list.append(Output(id: "speaker", label: "Speaker", kind: "speaker"))
        if hasWired {
            list.append(Output(id: "wired", label: "Headphones", kind: "wired"))
        }
        for port in inputs where Self.bluetooth.contains(port.portType) {
            list.append(Output(id: port.uid, label: port.portName, kind: "bluetooth"))
        }
        // A Bluetooth output with no mic of its own (A2DP, LE): listed as it plays, when it does.
        for port in session.currentRoute.outputs where Self.bluetooth.contains(port.portType)
            && !list.contains(where: { $0.label == port.portName }) {
            list.append(Output(id: port.uid, label: port.portName, kind: "bluetooth"))
        }
        return list
    }

    /// The output playing now, by `Output.id`.
    static var currentOutput: String? {
        guard let port = AVAudioSession.sharedInstance().currentRoute.outputs.first else { return nil }
        switch port.portType {
        case .builtInSpeaker: return "speaker"
        case .builtInReceiver: return "receiver"
        case .headphones: return "wired"
        default:
            guard bluetooth.contains(port.portType) else { return nil }
            // An HFP headset's input and output share its name (their uids may differ in suffix).
            return outputs.first { $0.kind == "bluetooth" && $0.label == port.portName }?.id ?? port.uid
        }
    }

    private static let bluetooth: Set<AVAudioSession.Port> = [.bluetoothHFP, .bluetoothA2DP, .bluetoothLE]

    /// Plays the call through `id` (an `Output.id`).
    static func select(output id: String) {
        let session = AVAudioSession.sharedInstance()
        let inputs = session.availableInputs ?? []
        do {
            switch id {
            case "speaker":
                prefersSpeaker = true
                try session.setPreferredInput(inputs.first { $0.portType == .builtInMic })
                try session.overrideOutputAudioPort(.speaker)
            case "receiver":
                prefersSpeaker = false
                try session.setPreferredInput(inputs.first { $0.portType == .builtInMic })
                try session.overrideOutputAudioPort(.none)
            case "wired":
                try session.overrideOutputAudioPort(.none)
                try session.setPreferredInput(inputs.first { $0.portType == .headsetMic })
            default:
                try session.overrideOutputAudioPort(.none)
                if let port = inputs.first(where: { $0.uid == id }) { try session.setPreferredInput(port) }
            }
        } catch {
            log.error("[voice] output \(id, privacy: .public) not chosen: \(error.localizedDescription, privacy: .public)")
        }
        onRouteChange?()
    }

    /// With nothing plugged in, the built-in route the user prefers (the loudspeaker at first).
    private static func applyRoute() {
        let session = AVAudioSession.sharedInstance()
        guard session.currentRoute.outputs.first?.portType == .builtInReceiver, prefersSpeaker else { return }
        try? session.overrideOutputAudioPort(.speaker)
    }

    private static func observe() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers.append(center.addObserver(
            forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main
        ) { _ in
            MainActor.assumeIsolated {
                // A headset went: back to the built-in route the user chose.
                applyRoute()
                onRouteChange?()
            }
        })
        observers.append(center.addObserver(
            forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
        ) { note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let type = raw.flatMap(AVAudioSession.InterruptionType.init(rawValue:))
            MainActor.assumeIsolated {
                // A phone call or Siri took the session; the call resumes when it gives it back. With
                // CallKit (step 2) the provider's activation callbacks do this instead.
                guard owner == .app, isInCall else { return }
                switch type {
                case .began: systemDeactivated()
                case .ended:
                    do {
                        try AVAudioSession.sharedInstance().setActive(true)
                        systemActivated()
                    } catch {
                        log.error("[voice] not resumed: \(error.localizedDescription, privacy: .public)")
                    }
                default: break
                }
            }
        })
    }
}
