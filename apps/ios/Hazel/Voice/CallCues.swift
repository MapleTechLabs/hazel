import AVFoundation

/// The call's sounds, as the web draws them (`web/src/voice/cues.ts`): two soft notes when you join
/// or leave, one when someone else does, and the incoming call's ring where CallKit cannot ring. Synthesized once into WAV data and played well under
/// speech: in the call's session while a call holds it, else (the "left" after a call ends) in the
/// ambient one, mixed with others, so a cue never takes the audio back from other apps.
@MainActor
enum CallCues {
    private static let notes: [String: [Double]] = [
        "joined": [523.25, 783.99],
        "left": [783.99, 523.25],
        "peerJoined": [659.25],
        "peerLeft": [440],
        // The incoming call's chime where CallKit cannot ring: the web's ringtone (`ringtone.ts`).
        "ring": [659.25, 880, 659.25, 880],
    ]
    private static let noteSeconds = 0.11
    private static let releaseSeconds = 0.16
    private static let peak = 0.12
    private static let rate = 44_100.0

    private static var cache: [String: Data] = [:]
    /// The players sounding now (AVAudioPlayer stops when it is let go).
    private static var playing: [AVAudioPlayer] = []

    static func play(_ name: String, volume: Double) {
        guard volume > 0, let data = wav(name) else { return }
        if !CallAudio.isInCall {
            try? AVAudioSession.sharedInstance().setCategory(.ambient, options: [.mixWithOthers])
        }
        guard let player = try? AVAudioPlayer(data: data) else { return }
        player.volume = Float(min(1, volume))
        playing.removeAll { !$0.isPlaying }
        playing.append(player)
        player.play()
    }

    private static func wav(_ name: String) -> Data? {
        if let data = cache[name] { return data }
        guard let frequencies = notes[name] else { return nil }
        let total = Double(frequencies.count) * noteSeconds + releaseSeconds
        let count = Int(total * rate)
        var samples = [Double](repeating: 0, count: count)
        for (index, frequency) in frequencies.enumerated() {
            let start = Double(index) * noteSeconds
            let length = noteSeconds + releaseSeconds
            for frame in 0..<Int(length * rate) {
                let t = Double(frame) / rate
                let at = Int((start + t) * rate)
                guard at < count else { break }
                // A 12 ms attack, then an exponential fall to silence: the web's gain ramps.
                let envelope = t < 0.012 ? t / 0.012 : exp(-(t - 0.012) / (length / 6))
                samples[at] += sin(2 * .pi * frequency * t) * envelope * peak
            }
        }
        var data = Data()
        func append<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        data.append(contentsOf: Array("RIFF".utf8)); append(UInt32(36 + count * 2))
        data.append(contentsOf: Array("WAVEfmt ".utf8)); append(UInt32(16)); append(UInt16(1)); append(UInt16(1))
        append(UInt32(rate)); append(UInt32(rate * 2)); append(UInt16(2)); append(UInt16(16))
        data.append(contentsOf: Array("data".utf8)); append(UInt32(count * 2))
        for sample in samples { append(Int16(max(-1, min(1, sample)) * Double(Int16.max))) }
        cache[name] = data
        return data
    }
}
