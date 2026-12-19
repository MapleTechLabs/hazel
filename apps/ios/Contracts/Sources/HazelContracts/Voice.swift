import Foundation

/// What the self peer reports while a microphone publication is in flight.
public func selfMicrophoneMuted(requestedOff: Bool, publishing: Bool, sdkEnabled: Bool) -> Bool {
    publishing ? requestedOff : !sdkEnabled
}

public struct RingIdentity: Equatable, Sendable {
    public static let lifetimeSeconds = 30.0
    public let channelId: String
    public let startedAt: Double

    public init(channelId: String, startedAt: Double) {
        self.channelId = channelId
        self.startedAt = startedAt
    }

    public func ended(by end: RingIdentity, originalStart: Bool) -> Bool {
        guard channelId == end.channelId else { return false }
        if startedAt == end.startedAt { return true }
        // Older producers could send the earliest *remaining* join. Within the
        // same channel this is either our group or a call that superseded it.
        // An older timestamp can never terminate a later ring.
        let delta = end.startedAt - startedAt
        return !originalStart && delta > 0 && delta < Self.lifetimeSeconds * 1000
    }
}

/// PushKit requires a report per delivery. Multiple reports may be awaiting
/// CallKit for one identity. At most one becomes the visible system call.
public struct RingReports: Sendable {
    public enum Disposition: Sendable { case show, fallback, discard }
    public enum Result: Sendable { case accepted, unentitled, refused }

    public private(set) var identity: RingIdentity?
    private var pending: Set<UUID> = []
    private var allowsFallback = true

    public init() {}

    public mutating func begin(_ id: UUID, for ring: RingIdentity) {
        if identity != ring {
            self = RingReports()
            identity = ring
        }
        pending.insert(id)
    }

    public mutating func finish(_ id: UUID, _ result: Result) -> Disposition {
        guard pending.remove(id) != nil else { return .discard }
        if result == .accepted {
            self = RingReports()
            return .show
        }
        // A system policy refusal must not be bypassed by a duplicate error.
        if result == .refused { allowsFallback = false }
        guard pending.isEmpty else { return .discard }
        identity = nil
        return allowsFallback ? .fallback : .discard
    }
}
