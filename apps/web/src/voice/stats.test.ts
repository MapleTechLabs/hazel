import { describe, expect, test } from "vitest"
import type { VoiceRoute, VoiceStats } from "@hazel/shared-screens/voice/protocol"
import {
	bitrateLabel,
	codecLabel,
	jitterRating,
	lossRating,
	millisecondsLabel,
	NO_VALUE,
	overallRating,
	percentLabel,
	ratingLabel,
	routeLabel,
	routeNote,
	rttRating,
	worseOf,
} from "@hazel/shared-screens/voice/stats-labels"
import { namespaced, type StatsEntry, summarize } from "./stats"

/** A call's numbers out of `getStats()` entries, and how they read. */

const transport = { type: "transport", id: "T01", selectedCandidatePairId: "CP1" }
const pair = (overrides: Partial<Record<string, unknown>> = {}): StatsEntry => ({
	type: "candidate-pair",
	id: "CP1",
	localCandidateId: "L1",
	remoteCandidateId: "R1",
	state: "succeeded",
	nominated: true,
	currentRoundTripTime: 0.0234,
	bytesSent: 1000,
	bytesReceived: 1000,
	...overrides,
})
const local = (overrides: Partial<Record<string, unknown>> = {}): StatsEntry => ({
	type: "local-candidate",
	id: "L1",
	candidateType: "srflx",
	protocol: "udp",
	...overrides,
})
const remote: StatsEntry = { type: "remote-candidate", id: "R1", candidateType: "host", protocol: "udp" }
const opus: StatsEntry = {
	type: "codec",
	id: "C1",
	mimeType: "audio/opus",
	clockRate: 48000,
	channels: 2,
	sdpFmtpLine: "minptime=10;useinbandfec=1",
}
const outbound = (bytesSent: number): StatsEntry => ({
	type: "outbound-rtp",
	id: "O1",
	kind: "audio",
	codecId: "C1",
	bytesSent,
})
/** An outbound stream that also says how many packets it sent. */
const outboundWithPackets = (bytesSent: number, packetsSent: number): StatsEntry => ({
	...outbound(bytesSent),
	packetsSent,
})
const inbound = (
	id: string,
	fields: { bytesReceived: number; packetsReceived: number; packetsLost: number; jitter: number },
): StatsEntry => ({ type: "inbound-rtp", id, kind: "audio", codecId: "C1", ...fields })
const remoteInbound: StatsEntry = {
	type: "remote-inbound-rtp",
	id: "RI1",
	kind: "audio",
	roundTripTime: 0.05,
	fractionLost: 0.02,
	jitter: 0.004,
}

const first = [
	transport,
	pair(),
	local(),
	remote,
	opus,
	outbound(10_000),
	inbound("I1", { bytesReceived: 20_000, packetsReceived: 100, packetsLost: 0, jitter: 0.002 }),
	remoteInbound,
]

describe("summarize", () => {
	test("the first reading has the round trip, jitter, codec and route, and no rates yet", () => {
		const { stats, totals } = summarize(first, null, 1000)
		expect(stats).toEqual({
			rttMs: 23.4,
			jitterMs: 2,
			// Loss is the interval's: 0 of 100 since the call began is not a reading of now.
			lossInPercent: null,
			lossOutPercent: 2,
			bitrateOutKbps: null,
			bitrateInKbps: null,
			codec: {
				mimeType: "audio/opus",
				clockRate: 48000,
				channels: 2,
				parameters: "minptime=10;useinbandfec=1",
			},
			route: { local: "srflx", remote: "host", protocol: "udp", relayProtocol: null },
		})
		expect(totals).toEqual({
			atMs: 1000,
			outbound: { O1: { bytes: 10_000, packets: 0, lost: 0 } },
			inbound: { I1: { bytes: 20_000, packets: 100, lost: 0 } },
		})
	})

	test("loss since the call began is not the first reading's: it waits for an interval", () => {
		const lossy = inbound("I1", {
			bytesReceived: 90_000,
			packetsReceived: 900,
			packetsLost: 100,
			jitter: 0.002,
		})
		expect(summarize([lossy], null, 0).stats.lossInPercent).toBeNull()
	})

	test("rates and incoming loss cover the time since the reading before", () => {
		const { totals } = summarize(first, null, 1000)
		const next = [
			transport,
			pair(),
			local(),
			remote,
			opus,
			// 8,000 bytes in 2 s: 32 kbps.
			outbound(18_000),
			// 95 more received and 5 more lost: 5% of the 100 expected.
			inbound("I1", { bytesReceived: 35_000, packetsReceived: 195, packetsLost: 5, jitter: 0.012 }),
		]
		const { stats } = summarize(next, totals, 3000)
		expect(stats.bitrateOutKbps).toBe(32)
		expect(stats.bitrateInKbps).toBe(60)
		expect(stats.lossInPercent).toBe(5)
		expect(stats.jitterMs).toBe(12)
	})

	test("several incoming streams add up, and the worst jitter speaks", () => {
		const entries = [
			inbound("I1", { bytesReceived: 1000, packetsReceived: 50, packetsLost: 0, jitter: 0.002 }),
			inbound("I2", { bytesReceived: 3000, packetsReceived: 50, packetsLost: 0, jitter: 0.009 }),
		]
		const { stats, totals } = summarize(entries, null, 0)
		expect(stats.jitterMs).toBe(9)
		const next = [
			inbound("I1", { bytesReceived: 2000, packetsReceived: 90, packetsLost: 10, jitter: 0.002 }),
			inbound("I2", { bytesReceived: 5000, packetsReceived: 100, packetsLost: 0, jitter: 0.009 }),
		]
		// 3,000 bytes in 2 s over both; 10 lost of the 100 expected.
		expect(summarize(next, totals, 2000).stats).toMatchObject({ bitrateInKbps: 12, lossInPercent: 10 })
	})

	test("late packets on one stream do not cancel another stream's loss", () => {
		const first = [
			inbound("I1", { bytesReceived: 1000, packetsReceived: 100, packetsLost: 10, jitter: 0.002 }),
			inbound("I2", { bytesReceived: 1000, packetsReceived: 100, packetsLost: 0, jitter: 0.002 }),
		]
		// I1's 10 late packets come in (its lost count steps back), while I2 loses 10 new ones.
		const next = [
			inbound("I1", { bytesReceived: 2000, packetsReceived: 200, packetsLost: 0, jitter: 0.002 }),
			inbound("I2", { bytesReceived: 2000, packetsReceived: 190, packetsLost: 10, jitter: 0.002 }),
		]
		// 190 received and 10 lost: 5% of the 200 expected, not 0% from summing -10 and +10.
		expect(summarize(next, summarize(first, null, 0).totals, 2000).stats.lossInPercent).toBe(5)
	})

	test("a stream that went away leaves no interval to measure: unknown, then from the new baseline", () => {
		const both = [
			inbound("I1", { bytesReceived: 10_000, packetsReceived: 100, packetsLost: 0, jitter: 0.002 }),
			inbound("I2", { bytesReceived: 1500, packetsReceived: 15, packetsLost: 0, jitter: 0.002 }),
		]
		// I2 is gone: summed, 110 received after 115 would read as 10 lost of 5, 200%.
		const one = [
			inbound("I1", { bytesReceived: 11_000, packetsReceived: 110, packetsLost: 10, jitter: 0.002 }),
		]
		const gone = summarize(one, summarize(both, null, 0).totals, 2000)
		expect(gone.stats).toMatchObject({ lossInPercent: null, bitrateInKbps: null })

		const after = [
			inbound("I1", { bytesReceived: 12_000, packetsReceived: 119, packetsLost: 11, jitter: 0.002 }),
		]
		// 9 more received and 1 more lost: 10% of the 10 expected.
		expect(summarize(after, gone.totals, 4000).stats).toMatchObject({
			lossInPercent: 10,
			bitrateInKbps: 4,
		})
	})

	test("a stream replaced under the same id (its counters start over) gives no loss either", () => {
		const before = [
			inbound("I1", { bytesReceived: 50_000, packetsReceived: 500, packetsLost: 5, jitter: 0.002 }),
		]
		const restarted = [
			inbound("I1", { bytesReceived: 1000, packetsReceived: 10, packetsLost: 8, jitter: 0.002 }),
		]
		const { stats } = summarize(restarted, summarize(before, null, 0).totals, 2000)
		expect(stats).toMatchObject({ lossInPercent: null, bitrateInKbps: null })
	})

	test("an incoming stream that left does not blank what is sent", () => {
		const before = [
			outbound(10_000),
			inbound("I1", { bytesReceived: 1000, packetsReceived: 10, packetsLost: 0, jitter: 0.002 }),
		]
		const { stats } = summarize([outbound(18_000)], summarize(before, null, 0).totals, 2000)
		expect(stats).toMatchObject({ bitrateOutKbps: 32, bitrateInKbps: null, lossInPercent: null })
	})

	test("alone in a call: no incoming numbers, the far end's view of ours instead", () => {
		const { stats } = summarize(
			[transport, pair(), local(), remote, opus, outbound(10), remoteInbound],
			null,
			0,
		)
		expect(stats.lossInPercent).toBeNull()
		expect(stats.bitrateInKbps).toBeNull()
		expect(stats.jitterMs).toBe(4)
		expect(stats.codec?.mimeType).toBe("audio/opus")
	})

	test("without a candidate pair's round trip, the far end's report of it stands in", () => {
		const { stats } = summarize(
			[pair({ currentRoundTripTime: undefined }), local(), remoteInbound],
			null,
			0,
		)
		expect(stats.rttMs).toBe(50)
	})

	test("a browser with no transport entry: the nominated pair that succeeded", () => {
		const entries = [
			pair({ id: "CP0", state: "failed", nominated: false, localCandidateId: "L0" }),
			pair(),
			local(),
			local({ id: "L0", candidateType: "host" }),
			remote,
		]
		expect(summarize(entries, null, 0).stats.route?.local).toBe("srflx")
	})

	test("a counter that went backwards (a new connection) gives no rate rather than a negative one", () => {
		const { totals } = summarize([outbound(50_000)], null, 0)
		expect(summarize([outbound(1000)], totals, 2000).stats.bitrateOutKbps).toBeNull()
	})

	test("nothing connected yet reads as nothing", () => {
		expect(summarize([], null, 0).stats).toEqual({
			rttMs: null,
			jitterMs: null,
			lossInPercent: null,
			lossOutPercent: null,
			bitrateOutKbps: null,
			bitrateInKbps: null,
			codec: null,
			route: null,
		})
	})
})

describe("what is sent", () => {
	test("a stream replaced under its id (its packets sent start over) leaves no rate to measure", () => {
		const first = summarize([outboundWithPackets(10_000, 500)], null, 0)
		// More bytes, but fewer packets: not the same stream counting on.
		const replaced = summarize([outboundWithPackets(12_000, 20)], first.totals, 2000)
		expect(replaced.stats.bitrateOutKbps).toBeNull()
		// The same stream counting on measures as before.
		const going = summarize([outboundWithPackets(12_000, 600)], first.totals, 2000)
		expect(going.stats.bitrateOutKbps).toBe(8)
	})
})

describe("two connections", () => {
	test("ids are kept apart per connection, references with them", () => {
		expect(namespaced([transport, pair()], "0")).toEqual([
			{ type: "transport", id: "0:T01", selectedCandidatePairId: "0:CP1" },
			{ ...pair(), id: "0:CP1", localCandidateId: "0:L1", remoteCandidateId: "0:R1" },
		])
	})

	test("a publisher and a subscriber with the same ids: the busier pair is the call's route", () => {
		const publisher = namespaced([transport, pair({ bytesSent: 10 }), local(), remote], "0")
		const subscriber = namespaced(
			[
				transport,
				pair({ bytesReceived: 90_000, currentRoundTripTime: 0.08 }),
				local({ candidateType: "relay", relayProtocol: "tcp" }),
				remote,
			],
			"1",
		)
		const { stats } = summarize([...publisher, ...subscriber], null, 0)
		expect(stats.route).toEqual({ local: "relay", remote: "host", protocol: "udp", relayProtocol: "tcp" })
		expect(stats.rttMs).toBe(80)
	})
})

describe("labels", () => {
	test("a number not reported yet is a dash", () => {
		expect(millisecondsLabel(null)).toBe(NO_VALUE)
		expect(percentLabel(null)).toBe(NO_VALUE)
		expect(bitrateLabel(null)).toBe(NO_VALUE)
		expect(codecLabel(null)).toBe(NO_VALUE)
		expect(routeLabel(null)).toBe(NO_VALUE)
	})

	test("small numbers keep a decimal, large ones do not", () => {
		expect(millisecondsLabel(2.14)).toBe("2.1 ms")
		expect(millisecondsLabel(23.4)).toBe("23 ms")
		expect(percentLabel(0)).toBe("0%")
		expect(percentLabel(0.4)).toBe("0.4%")
		expect(percentLabel(12.6)).toBe("13%")
		expect(bitrateLabel(31.6)).toBe("32 kbps")
		expect(bitrateLabel(6.25)).toBe("6.3 kbps")
	})

	test("the codec with the switches that change how it sounds", () => {
		expect(
			codecLabel({
				mimeType: "audio/opus",
				clockRate: 48000,
				channels: 2,
				parameters: "minptime=10;useinbandfec=1;usedtx=1;stereo=1;maxaveragebitrate=96000",
			}),
		).toBe("Opus · 48 kHz · stereo · FEC · DTX · max 96 kbps")
		// Opus always negotiates two channels: without `stereo=1` a sender uses one.
		expect(
			codecLabel({ mimeType: "audio/opus", clockRate: 48000, channels: 2, parameters: "minptime=10" }),
		).toBe("Opus · 48 kHz · mono")
		expect(codecLabel({ mimeType: "audio/PCMU", clockRate: 8000, channels: 1, parameters: null })).toBe(
			"PCMU · 8 kHz · mono",
		)
	})

	test("the route says how media leaves, and warns about a relay or TCP", () => {
		const direct: VoiceRoute = { local: "host", remote: "host", protocol: "udp", relayProtocol: null }
		expect(routeLabel(direct)).toBe("Direct (host) · UDP")
		expect(routeNote(direct)).toBeNull()

		const relayed: VoiceRoute = { local: "relay", remote: "host", protocol: "udp", relayProtocol: "udp" }
		expect(routeLabel(relayed)).toBe("Relayed (TURN) · UDP")
		expect(routeNote(relayed)).toBe("Through a TURN relay.")

		// The relayed pair's own protocol is the relay's; ours to the relay is what costs.
		const overTls: VoiceRoute = { local: "relay", remote: "host", protocol: "udp", relayProtocol: "tls" }
		expect(routeLabel(overTls)).toBe("Relayed (TURN) · TLS")
		expect(routeNote(overTls)).toBe("TURN over TCP: expect added delay.")

		const iceTcp: VoiceRoute = { local: "srflx", remote: "host", protocol: "tcp", relayProtocol: null }
		expect(routeLabel(iceTcp)).toBe("Direct (STUN) · TCP")
		expect(routeNote(iceTcp)).toBe("ICE over TCP: expect added delay.")
	})
})

describe("ratings", () => {
	const reading = (over: Partial<VoiceStats>): VoiceStats => ({
		rttMs: 20,
		jitterMs: 2,
		lossInPercent: 0,
		lossOutPercent: 0,
		bitrateOutKbps: 32,
		bitrateInKbps: 32,
		codec: null,
		route: null,
		...over,
	})

	test("each number is good, okay or poor at its marks", () => {
		expect([rttRating(149), rttRating(150), rttRating(300)]).toEqual(["good", "okay", "poor"])
		expect([jitterRating(29.9), jitterRating(30), jitterRating(60)]).toEqual(["good", "okay", "poor"])
		expect([lossRating(1.9), lossRating(2), lossRating(6)]).toEqual(["good", "okay", "poor"])
		expect(rttRating(null)).toBeNull()
	})

	test("the connection is as good as its worst number", () => {
		expect(overallRating(reading({}))).toBe("good")
		expect(overallRating(reading({ jitterMs: 45 }))).toBe("okay")
		expect(overallRating(reading({ jitterMs: 45, lossOutPercent: 9 }))).toBe("poor")
	})

	test("a number not reported does not count, and nothing measured is no rating", () => {
		expect(overallRating(reading({ rttMs: null, jitterMs: null, lossInPercent: 3 }))).toBe("okay")
		expect(
			overallRating(
				reading({ rttMs: null, jitterMs: null, lossInPercent: null, lossOutPercent: null }),
			),
		).toBeNull()
		expect(overallRating(null)).toBeNull()
		expect(worseOf(null, "good")).toBe("good")
	})

	test("the words", () => {
		expect([ratingLabel("good"), ratingLabel("okay"), ratingLabel("poor")]).toEqual([
			"Good",
			"Okay",
			"Poor",
		])
	})
})
