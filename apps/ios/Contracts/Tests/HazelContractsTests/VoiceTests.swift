import Foundation
import HazelContracts
import Testing

struct VoiceTests {
    private let ring = RingIdentity(channelId: "group", startedAt: 1_000)
    private let next = RingIdentity(channelId: "group", startedAt: 4_000)

    @Test func selfMicFollowsIntentUntilTheSDKSettles() {
        #expect(!selfMicrophoneMuted(requestedOff: false, publishing: true, sdkEnabled: false))
        #expect(selfMicrophoneMuted(requestedOff: true, publishing: true, sdkEnabled: true))
        #expect(selfMicrophoneMuted(requestedOff: false, publishing: false, sdkEnabled: false))
        #expect(!selfMicrophoneMuted(requestedOff: true, publishing: false, sdkEnabled: true))
    }

    @Test func legacyGroupCancellationCannotDismissASuccessor() {
        let remaining = RingIdentity(channelId: "group", startedAt: 2_000)
        #expect(ring.ended(by: ring, originalStart: true))
        #expect(ring.ended(by: remaining, originalStart: false))
        #expect(!ring.ended(by: remaining, originalStart: true))
        #expect(!next.ended(by: remaining, originalStart: false))
        #expect(!next.ended(by: ring, originalStart: true))
        #expect(!ring.ended(by: RingIdentity(channelId: "other", startedAt: 2_000), originalStart: false))
        #expect(!ring.ended(by: RingIdentity(channelId: "group", startedAt: 31_000), originalStart: false))
    }

    @Test func firstAcceptedReportWinsRegardlessOfDuplicateCompletionOrder() {
        let first = UUID(), second = UUID()
        for refusedFirst in [true, false] {
            var reports = RingReports()
            reports.begin(first, for: ring)
            reports.begin(second, for: ring)
            if refusedFirst { #expect(reports.finish(second, .unentitled) == .discard) }
            #expect(reports.finish(first, .accepted) == .show)
            if !refusedFirst { #expect(reports.finish(second, .unentitled) == .discard) }
            #expect(reports.finish(first, .accepted) == .discard)
            #expect(reports.identity == nil)
        }
    }

    @Test func aSystemRefusalSuppressesFallbackAndAReplacementExpiresOldReports() {
        let first = UUID(), second = UUID(), replacement = UUID()
        var reports = RingReports()
        reports.begin(first, for: ring)
        reports.begin(second, for: ring)
        #expect(reports.finish(first, .refused) == .discard)
        #expect(reports.finish(second, .unentitled) == .discard)
        reports.begin(first, for: ring)
        reports.begin(replacement, for: next)
        #expect(reports.finish(first, .accepted) == .discard)
        #expect(reports.finish(replacement, .unentitled) == .fallback)
        #expect(reports.identity == nil)
    }
}
