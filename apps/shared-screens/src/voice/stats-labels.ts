/**
 * How a call's connection numbers read (`VoiceStats`): a rating for speech, and each number as text.
 * The numbers themselves come from the host's media (the web's `stats.ts`).
 */
import { Match, Option, Schema } from "effect"
import { CandidateKind, type VoiceCodec, type VoiceRoute, type VoiceStats } from "./protocol"

/** `value` to `digits` places. */
export const round = (value: number, digits: number) => {
	const scale = 10 ** digits
	return Math.round(value * scale) / scale
}

// RATINGS

/** How a number reads for speech. A null is a number the browser has not reported. */
export type Rating = "good" | "okay" | "poor"

const rate = (value: number | null, okayFrom: number, poorFrom: number): Rating | null =>
	value === null ? null : value < okayFrom ? "good" : value < poorFrom ? "okay" : "poor"

/** Round trip: under 150 ms a conversation flows; from 300 ms people talk over each other. */
export const rttRating = (rttMs: number | null) => rate(rttMs, 150, 300)
/** Jitter: under 30 ms the buffer hides it; from 60 ms words drop out. */
export const jitterRating = (jitterMs: number | null) => rate(jitterMs, 30, 60)
/** Loss: Opus conceals up to about 2%; from 6% speech breaks up. */
export const lossRating = (lossPercent: number | null) => rate(lossPercent, 2, 6)

const RANK = { good: 0, okay: 1, poor: 2 } as const satisfies Record<Rating, number>

/** The worse of two ratings; one that is missing does not count. */
export const worseOf = (a: Rating | null, b: Rating | null): Rating | null =>
	a === null ? b : b === null ? a : RANK[a] >= RANK[b] ? a : b

/** The connection in one word: its worst number. Null before anything was measured. */
export const overallRating = (stats: VoiceStats | null): Rating | null =>
	stats === null
		? null
		: [
				rttRating(stats.rttMs),
				jitterRating(stats.jitterMs),
				lossRating(stats.lossInPercent),
				lossRating(stats.lossOutPercent),
			].reduce<Rating | null>(worseOf, null)

export const ratingLabel = (rating: Rating): string =>
	Match.value(rating).pipe(
		Match.when("good", () => "Good"),
		Match.when("okay", () => "Okay"),
		Match.when("poor", () => "Poor"),
		Match.exhaustive,
	)

// LABELS

/** What a number not reported yet shows. */
export const NO_VALUE = "–"

export const millisecondsLabel = (value: number | null) =>
	value === null ? NO_VALUE : `${value < 10 ? round(value, 1) : Math.round(value)} ms`

export const percentLabel = (value: number | null) =>
	value === null ? NO_VALUE : `${value === 0 ? 0 : value < 10 ? round(value, 1) : Math.round(value)}%`

export const bitrateLabel = (value: number | null) =>
	value === null ? NO_VALUE : `${value < 10 ? round(value, 1) : Math.round(value)} kbps`

/** `key=value` pairs of an `a=fmtp` line. */
const fmtpOf = (parameters: string | null): ReadonlyMap<string, string> =>
	new Map(
		(parameters ?? "")
			.split(";")
			.map((pair) => pair.trim().split("="))
			.filter((pair): pair is [string, string] => pair.length === 2 && pair[0] !== ""),
	)

/** `Opus · 48 kHz · stereo · FEC · DTX`: the codec and the switches that change how it sounds. */
export const codecLabel = (codec: VoiceCodec | null): string => {
	if (codec === null) return NO_VALUE
	const name = codec.mimeType.replace(/^audio\//i, "")
	const fmtp = fmtpOf(codec.parameters)
	const maxKbps = Number(fmtp.get("maxaveragebitrate")) / 1000
	return [
		name.toLowerCase() === "opus" ? "Opus" : name.toUpperCase(),
		codec.clockRate === null ? null : `${round(codec.clockRate / 1000, 1)} kHz`,
		// Opus always negotiates two channels; `stereo=1` is what makes a sender use both.
		fmtp.get("stereo") === "1" ? "stereo" : codec.channels === 1 || fmtp.size > 0 ? "mono" : null,
		fmtp.get("useinbandfec") === "1" ? "FEC" : null,
		fmtp.get("usedtx") === "1" ? "DTX" : null,
		Number.isFinite(maxKbps) && maxKbps > 0 ? `max ${Math.round(maxKbps)} kbps` : null,
	]
		.filter((part) => part !== null)
		.join(" · ")
}

const kindLabel = (kind: CandidateKind): string =>
	Match.value(kind).pipe(
		Match.when("host", () => "Direct (host)"),
		Match.when("srflx", () => "Direct (STUN)"),
		Match.when("prflx", () => "Direct (peer reflexive)"),
		Match.when("relay", () => "Relayed (TURN)"),
		Match.when("unknown", () => "Unknown"),
		Match.exhaustive,
	)

/** `Relayed (TURN) · TCP`: the local candidate's kind, and the transport to the next hop. */
export const routeLabel = (route: VoiceRoute | null): string => {
	if (route === null) return NO_VALUE
	// A relayed pair's own protocol is the relay's to the far end; ours to the relay is `relayProtocol`.
	const transport = (route.relayProtocol ?? route.protocol).toUpperCase()
	return `${kindLabel(route.local)} · ${transport}`
}

/** Whether media crosses a TURN relay, or TCP anywhere: both cost latency worth knowing about. */
export const routeNote = (route: VoiceRoute | null): string | null => {
	if (route === null) return null
	const overTcp = (route.relayProtocol ?? route.protocol) !== "udp"
	if (route.local === "relay")
		return overTcp ? "TURN over TCP: expect added delay." : "Through a TURN relay."
	return overTcp ? "ICE over TCP: expect added delay." : null
}
