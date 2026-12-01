import AVFoundation
import os
import UserNotifications

/// The notification sound settings (My settings > Notifications, `script/sounds.ts`), as the web
/// keeps them (`web/src/notification-sound.ts`): on, volume 0...1, which sound, and the
/// least time between two sounds.
struct SoundSettings: Codable, Equatable, Sendable {
    var enabled: Bool
    var volume: Double
    var soundFile: String
    var cooldownMs: Double

    static let defaults = SoundSettings(enabled: true, volume: 0.5, soundFile: "notification01", cooldownMs: 1000)
}

/// The app's notification sounds: the settings the script keeps here (UserDefaults, so they outlive
/// a relaunch and are read without the script), the sound a push shown in the app plays by them
/// (`PushCenter`'s foreground presentation), and the settings page's previews. The sounds are the
/// web's own (`web/public/sounds`, bundled as `sounds/`), played in the ambient session so
/// the user's music keeps playing and the ring/silent switch mutes them.
@MainActor
enum NotificationSounds {
    static let log = Logger(subsystem: "sh.hazel.app", category: "sounds")
    nonisolated private static let key = "sh.hazel.sounds.settings"
    private static let sounds: Set<String> = ["notification01", "notification03"]

    /// The player sounding now (AVAudioPlayer stops when it is let go).
    private static var player: AVAudioPlayer?
    /// When a push last played a sound, for the cooldown.
    private static var lastPlayed: Date?

    /// The JSON the script last stored, as it gave it.
    nonisolated static var storedJson: String? { UserDefaults.standard.string(forKey: key) }

    nonisolated static func store(_ json: String) {
        UserDefaults.standard.set(json, forKey: key)
    }

    nonisolated static var settings: SoundSettings {
        guard let json = storedJson,
              let settings = try? JSONDecoder().decode(SoundSettings.self, from: Data(json.utf8))
        else { return .defaults }
        return settings
    }

    /// A message shown while the app is open: its sound, when on and out of the cooldown. Whether
    /// one played.
    @discardableResult
    static func playForMessage() -> Bool {
        let settings = settings
        guard settings.enabled else { return false }
        let now = Date()
        if let lastPlayed, now.timeIntervalSince(lastPlayed) * 1000 < settings.cooldownMs { return false }
        // The cooldown starts only once a sound really played: a failed attempt leaves the next one free.
        guard play(settings) else { return false }
        lastPlayed = now
        return true
    }

    /// The settings page's preview: the chosen sound now, whether or not sounds are on.
    static func test() {
        play(settings)
    }

    /// Whether the sound started.
    @discardableResult
    private static func play(_ settings: SoundSettings) -> Bool {
        let name = sounds.contains(settings.soundFile) ? settings.soundFile : SoundSettings.defaults.soundFile
        guard let url = Bundle.main.url(forResource: name, withExtension: "mp3", subdirectory: "sounds") else {
            log.error("[sounds] \(name, privacy: .public).mp3 is not in the bundle")
            return false
        }
        do {
            // In a call the session is the call's (`CallAudio`): the sound plays in it, unchanged.
            if !CallAudio.isInCall {
                try AVAudioSession.sharedInstance().setCategory(.ambient, options: [.mixWithOthers])
                try AVAudioSession.sharedInstance().setActive(true)
            }
            let player = try AVAudioPlayer(contentsOf: url)
            player.volume = Float(min(max(settings.volume, 0), 1))
            self.player = player
            return player.play()
        } catch {
            log.error("[sounds] not played: \(error.localizedDescription, privacy: .public)")
            return false
        }
    }

    /// The settings page's test notification: asks for permission when not asked yet, then posts one
    /// at once. Whether it was permitted and handed to the system to show.
    static func testNotification() async -> Bool {
        let center = UNUserNotificationCenter.current()
        var status = await center.notificationSettings().authorizationStatus
        if status == .notDetermined {
            let granted = (try? await center.requestAuthorization(options: [.alert, .badge, .sound])) ?? false
            status = granted ? .authorized : .denied
        }
        guard [.authorized, .provisional, .ephemeral].contains(status) else { return false }
        let content = UNMutableNotificationContent()
        content.title = "Jane Smith in #general"
        content.body = "Hey! This is what your notifications will look like."
        do {
            try await center.add(
                UNNotificationRequest(identifier: "hazel-test-\(UUID().uuidString)", content: content, trigger: nil)
            )
            return true
        } catch {
            log.error("[sounds] test notification failed: \(error.localizedDescription, privacy: .public)")
            return false
        }
    }
}
