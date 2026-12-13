import LiveKit

/// The Broadcast Upload extension (ReplayKit): the screen the user shares from the system's picker
/// (`VoiceSession.setScreenShare`, `BroadcastManager.requestActivation`), sent to the app over the App
/// Group's socket, where LiveKit publishes it as the call's screen share. LiveKit's handler does it all;
/// the App Group and the extension's id are named in both Info.plists (`RTCAppGroupIdentifier`,
/// `RTCScreenSharingExtension`), as LiveKit would otherwise guess them from a lowercase `.broadcast`.
final class SampleHandler: LKSampleHandler, @unchecked Sendable {}
