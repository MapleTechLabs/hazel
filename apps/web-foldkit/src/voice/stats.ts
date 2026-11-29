/**
 * A call's connection numbers out of `RTCPeerConnection.getStats()`, the same for both providers so
 * they compare: round trip, jitter, loss, audio bitrate each way, the codec and the ICE route. Pure:
 * `summarize` takes the reports' entries and the last reading's counters, and the labels are text.
 */
import { Match, Option, Schema } from "effect"
import { CandidateKind, type VoiceCodec, type VoiceRoute, type VoiceStats } from "./protocol"

/** One entry of an `RTCStatsReport`: a bag of fields keyed by `type`. */
export type StatsEntry = Readonly<Record<string, unknown>>

/** The counters a rate needs from the reading before. */
export interface StatsTotals {
	readonly atMs: number
	readonly bytesSent: number
	readonly bytesReceived: number
	readonly packetsReceived: number
	readonly packetsLost: number
}

/**
 * One connection's entries with their ids made its own. Ids are unique per connection only (two
 * connections both have a transport `T01`), so each `id` and every `...Id` reference gets `scope`.
 */
export const namespaced = (entries: ReadonlyArray<StatsEntry>, scope: string): ReadonlyArray<StatsEntry> =>
	entries.map((entry) =>
		Object.fromEntries(
			Object.entries(entry).map(([field, value]) => [
				field,
				typeof value === "string" && (field === "id" || field.endsWith("Id"))
					? `${scope}:${value}`
					: value,
			]),
		),
	)

const numberOf = (entry: StatsEntry, field: string): number | null => {
	const value = entry[field]
	return typeof value === "number" && Number.isFinite(value) ? value : null
}
const textOf = (entry: StatsEntry, field: string): string | null => {
	const value = entry[field]
	return typeof value === "string" && value !== "" ? value : null
}
const sumOf = (entries: ReadonlyArray<StatsEntry>, field: string) =>
	entries.reduce((sum, entry) => sum + (numberOf(entry, field) ?? 0), 0)
const maxOf = (entries: ReadonlyArray<StatsEntry>, field: string): number | null =>
	entries.reduce<number | null>((max, entry) => {
		const value = numberOf(entry, field)
		return value === null ? max : max === null ? value : Math.max(max, value)
	}, null)

/** Audio RTP entries of `type`; Safari says `mediaType` where the others say `kind`. */
const audioOf = (entries: ReadonlyArray<StatsEntry>, type: string) =>
	entries.filter((entry) => entry.type === type && (entry.kind ?? entry.mediaType ?? "audio") === "audio")

/**
 * The candidate pair media flows on. Each connection's `transport` names its own; without one
 * (Firefox) it is the pair marked `selected`, or nominated and succeeded. With two connections (a
 * publisher and a subscriber) the busier pair speaks for the call.
 */
const selectedPair = (entries: ReadonlyArray<StatsEntry>): StatsEntry | null => {
	const pairs = entries.filter((entry) => entry.type === "candidate-pair")
	const named = new Set(
		entries
			.filter((entry) => entry.type === "transport")
			.map((entry) => textOf(entry, "selectedCandidatePairId"))
			.filter((id) => id !== null),
	)
	const chosen = pairs.filter((pair) =>
		named.size > 0
			? named.has(textOf(pair, "id") ?? "")
			: pair.selected === true || (pair.nominated === true && pair.state === "succeeded"),
	)
	const traffic = (pair: StatsEntry) =>
		(numberOf(pair, "bytesSent") ?? 0) + (numberOf(pair, "bytesReceived") ?? 0)
	return chosen.reduce<StatsEntry | null>(
		(busiest, pair) => (busiest === null || traffic(pair) > traffic(busiest) ? pair : busiest),
		null,
	)
}

const decodeKind = Schema.decodeUnknownOption(CandidateKind)
const kindOf = (candidate: StatsEntry): CandidateKind =>
	Option.getOrElse(decodeKind(candidate.candidateType), () => "unknown" as const)

const byId = (entries: ReadonlyArray<StatsEntry>, id: string | null) =>
	id === null ? undefined : entries.find((entry) => entry.id === id)

const routeOf = (entries: ReadonlyArray<StatsEntry>, pair: StatsEntry | null): VoiceRoute | null => {
	if (pair === null) return null
	const local = byId(entries, textOf(pair, "localCandidateId"))
	const remote = byId(entries, textOf(pair, "remoteCandidateId"))
	if (local === undefined) return null
	return {
		local: kindOf(local),
		remote: remote === undefined ? "unknown" : kindOf(remote),
		protocol: (textOf(local, "protocol") ?? "udp").toLowerCase(),
		relayProtocol: textOf(local, "relayProtocol")?.toLowerCase() ?? null,
	}
}

/** The codec we send with, else the one we receive (alone in a call nothing is sent back). */
const codecOf = (
	entries: ReadonlyArray<StatsEntry>,
	outbound: ReadonlyArray<StatsEntry>,
	inbound: ReadonlyArray<StatsEntry>,
): VoiceCodec | null => {
	const codecId = [...outbound, ...inbound]
		.map((entry) => textOf(entry, "codecId"))
		.find((id) => id !== null)
	const codec = byId(entries, codecId ?? null)
	const mimeType = codec === undefined ? null : textOf(codec, "mimeType")
	if (codec === undefined || mimeType === null) return null
	return {
		mimeType,
		clockRate: numberOf(codec, "clockRate"),
		channels: numberOf(codec, "channels"),
		parameters: textOf(codec, "sdpFmtpLine"),
	}
}

const round = (value: number, digits: number) => {
	const scale = 10 ** digits
	return Math.round(value * scale) / scale
}

/** A rate from two counters; null on the first reading, or when the clock or the counter went back. */
const kbpsOf = (bytes: number, previous: number | undefined, elapsedMs: number): number | null =>
	previous === undefined || elapsedMs <= 0 || bytes < previous
		? null
		: round(((bytes - previous) * 8) / elapsedMs, 1)

/**
 * A reading from every entry of the call's connections. `previous` is the last reading's counters
 * (null on the first): rates and incoming loss cover the time since, so they follow the moment.
 */
export const summarize = (
	entries: ReadonlyArray<StatsEntry>,
	previous: StatsTotals | null,
	nowMs: number,
): { readonly stats: VoiceStats; readonly totals: StatsTotals } => {
	const outbound = audioOf(entries, "outbound-rtp")
	const inbound = audioOf(entries, "inbound-rtp")
	const remoteInbound = audioOf(entries, "remote-inbound-rtp")
	const pair = selectedPair(entries)

	const totals: StatsTotals = {
		atMs: nowMs,
		bytesSent: sumOf(outbound, "bytesSent"),
		bytesReceived: sumOf(inbound, "bytesReceived"),
		packetsReceived: sumOf(inbound, "packetsReceived"),
		packetsLost: sumOf(inbound, "packetsLost"),
	}
	const elapsedMs = previous === null ? 0 : nowMs - previous.atMs
	const received = totals.packetsReceived - (previous?.packetsReceived ?? 0)
	const lost = Math.max(0, totals.packetsLost - (previous?.packetsLost ?? 0))
	const expected = received + lost

	const pairRtt = pair === null ? null : numberOf(pair, "currentRoundTripTime")
	const rtt = pairRtt ?? maxOf(remoteInbound, "roundTripTime")
	// What we hear, else (alone, or muted peers) what the far end measures of what we send.
	const jitter = maxOf(inbound, "jitter") ?? maxOf(remoteInbound, "jitter")
	const lossOut = maxOf(remoteInbound, "fractionLost")

	return {
		totals,
		stats: {
			rttMs: rtt === null ? null : round(rtt * 1000, 1),
			jitterMs: jitter === null ? null : round(jitter * 1000, 1),
			lossInPercent: inbound.length === 0 || expected <= 0 ? null : round((lost / expected) * 100, 1),
			lossOutPercent: lossOut === null ? null : round(lossOut * 100, 1),
			bitrateOutKbps:
				outbound.length === 0 ? null : kbpsOf(totals.bytesSent, previous?.bytesSent, elapsedMs),
			bitrateInKbps:
				inbound.length === 0
					? null
					: kbpsOf(totals.bytesReceived, previous?.bytesReceived, elapsedMs),
			codec: codecOf(entries, outbound, inbound),
			route: routeOf(entries, pair),
		},
	}
}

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
	return overTcp ? "ICE over TCP: UDP is blocked on this network." : null
}
