/**
 * Which DM call rings the user (`IncomingCall.ts`), from the synced `voice_participants` of their
 * direct messages: a call rings while it is younger than `DM_CALL_RING_MS` (from its first
 * participant's `joinedAt`), the user is not in it, and they have not answered or declined it here.
 * Its caller is whoever started it. Pure.
 */
import { DM_CALL_RING_MS } from "@hazel/domain/rpc"
import type { UserId } from "@hazel/schema"
import { Schema } from "effect"

/** Someone in the call of one of the user's DMs, with what the ring shows of them and the DM. */
export const DmCallRow = Schema.Struct({
	channelId: Schema.String,
	/** `single` (1:1) or `direct` (a group DM). */
	channelType: Schema.String,
	channelName: Schema.String,
	userId: Schema.String,
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
	joinedAtMs: Schema.Finite,
})
export type DmCallRow = typeof DmCallRow.Type

export const RingingCall = Schema.Struct({
	/** The call: its DM and when it started, so a declined call never rings again but the next one does. */
	key: Schema.String,
	channelId: Schema.String,
	/** What the ring says: the caller, and for a group DM where. */
	callerName: Schema.String,
	callerAvatarUrl: Schema.NullOr(Schema.String),
	/** A named group DM's name; null for a 1:1 DM. */
	groupName: Schema.NullOr(Schema.String),
	/** The call's title in the call bar once joined. */
	title: Schema.String,
	startedAtMs: Schema.Finite,
})
export type RingingCall = typeof RingingCall.Type

export const callKeyOf = (channelId: string, startedAtMs: number) => `${channelId}:${startedAtMs}`

/**
 * The call that rings now, the newest if several do; null when none. A call started "in the
 * future" (the server's clock ahead of this one) counts as just started.
 */
export const ringingCallOf = (input: {
	readonly rows: ReadonlyArray<DmCallRow>
	readonly userId: UserId | string
	readonly nowMs: number
	readonly handled: ReadonlyArray<string>
}): RingingCall | null => {
	const byChannel = new Map<string, Array<DmCallRow>>()
	for (const row of input.rows) {
		const list = byChannel.get(row.channelId)
		if (list === undefined) byChannel.set(row.channelId, [row])
		else list.push(row)
	}
	let ringing: RingingCall | null = null
	for (const [channelId, people] of byChannel) {
		if (people.some((person) => person.userId === input.userId)) continue
		const caller = people.reduce((first, person) =>
			person.joinedAtMs < first.joinedAtMs ? person : first,
		)
		const startedAtMs = caller.joinedAtMs
		if (input.nowMs >= startedAtMs + DM_CALL_RING_MS) continue
		const key = callKeyOf(channelId, startedAtMs)
		if (input.handled.includes(key)) continue
		if (ringing !== null && ringing.startedAtMs >= startedAtMs) continue
		const groupName =
			caller.channelType === "direct" && caller.channelName.trim() !== "" ? caller.channelName : null
		ringing = {
			key,
			channelId,
			callerName: caller.name,
			callerAvatarUrl: caller.avatarUrl,
			groupName,
			title: groupName ?? caller.name,
			startedAtMs,
		}
	}
	return ringing
}

/** When the ringing call stops ringing on its own, for the clock that ends it. */
export const ringEndsAt = (call: RingingCall) => call.startedAtMs + DM_CALL_RING_MS
