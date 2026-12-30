import { ChannelId, UserId } from "@hazel/schema"
import { Duration, Schema } from "effect"

/** Port of `hooks/use-presence.ts`: the signed-in user's own status, AFK and heartbeat. */

export const AFK_TIMEOUT_MS = Duration.toMillis(Duration.minutes(15))
/** The server expires the session after 90s (`presence-timing.ts`): one lost heartbeat must not do it. */
export const HEARTBEAT_INTERVAL = Duration.seconds(30)
export const ACTIVITY_THROTTLE_MS = 1_000
export const SYNC_DEBOUNCE = Duration.millis(300)
/** After a failed write the sync runs again after this long, doubling per failure up to the cap. */
export const SYNC_RETRY_BASE_MS = 2_000
export const SYNC_RETRY_MAX_MS = 60_000

/** The statuses a user can pick (legacy `PresenceStatus` in the palette's `StatusView`). */
export const PresenceStatus = Schema.Literals(["online", "away", "busy", "dnd"])
export type PresenceStatus = typeof PresenceStatus.Type

/** What the server holds after a `userPresenceStatus.update` it confirmed (legacy `previousValuesRef`). */
export const Sent = Schema.Struct({
	status: PresenceStatus,
	activeChannelId: Schema.NullOr(ChannelId),
})
export type Sent = typeof Sent.Type

/**
 * The write pipeline, one `userPresenceStatus.update` at a time. Every timer and write carries the
 * `version` it was started under, so a late one from an earlier state is ignored.
 * - `Idle`: the server has (or is about to be told) everything.
 * - `Debouncing`: a change waits out the 300ms debounce.
 * - `Sending`: a write for `snapshot` is in flight; `dirty` when something changed meanwhile, which is
 *   sent once this write lands. `failures` counts the failed writes before this one.
 * - `Retrying`: `failures` writes failed in a row; the next runs after the backoff with the latest state.
 */
export const Sync = Schema.Union([
	Schema.TaggedStruct("Idle", {}),
	Schema.TaggedStruct("Debouncing", { version: Schema.Finite }),
	Schema.TaggedStruct("Sending", {
		version: Schema.Finite,
		snapshot: Sent,
		dirty: Schema.Boolean,
		failures: Schema.Finite,
	}),
	Schema.TaggedStruct("Retrying", { version: Schema.Finite, failures: Schema.Finite }),
])
export type Sync = typeof Sync.Type

export const Model = Schema.Struct({
	/** The user `PresenceProvider` runs for: set inside the loaded org layout, null elsewhere. */
	userId: Schema.NullOr(UserId),
	/** `currentChannelIdAtom`. */
	activeChannelId: Schema.NullOr(ChannelId),
	/** Window focused and document visible; while not, the server is told no channel is open. */
	isWindowFocused: Schema.Boolean,
	/** `lastActivityAtom`; 0 until the first context or activity arrives. */
	lastActivityMs: Schema.Finite,
	isAfk: Schema.Boolean,
	/** `manualStatusAtom`: a status picked in the palette, ahead of the AFK-derived one. */
	manualStatus: Schema.NullOr(PresenceStatus),
	/** The last write the server confirmed; null until this mount's first write lands. */
	sent: Schema.NullOr(Sent),
	sync: Sync,
	/** The last version handed out to a `sync` state; the next one is one higher. */
	syncVersion: Schema.Finite,
	isHeartbeatInFlight: Schema.Boolean,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
	userId: null,
	activeChannelId: null,
	isWindowFocused: true,
	lastActivityMs: 0,
	isAfk: false,
	manualStatus: null,
	sent: null,
	sync: { _tag: "Idle" },
	syncVersion: 0,
	isHeartbeatInFlight: false,
})

/** `computedPresenceStatusAtom`: a manual status overrides the AFK-derived away/online. */
export const computedStatusOf = (model: Model): PresenceStatus =>
	model.manualStatus ?? (model.isAfk ? "away" : "online")

/**
 * The channel the server is told the user is reading. The server skips notifications for that
 * channel, so a window in the background reports none and its messages still notify (and play).
 */
export const reportedChannelIdOf = (model: Model): ChannelId | null =>
	model.isWindowFocused ? model.activeChannelId : null

export const isAfkAt = (lastActivityMs: number, nowMs: number) => nowMs - lastActivityMs >= AFK_TIMEOUT_MS

/** The version the debounce Subscription waits under, or null when nothing is debouncing. */
export const debouncingVersionOf = (model: Model): number | null =>
	model.sync._tag === "Debouncing" ? model.sync.version : null

/** The backoff before re-syncing after `failedSyncs` failed writes in a row. */
export const syncRetryDelayMs = (failedSyncs: number) =>
	Math.min(SYNC_RETRY_MAX_MS, SYNC_RETRY_BASE_MS * 2 ** Math.max(0, failedSyncs - 1))

export type UpdatePayload = {
	readonly status?: PresenceStatus
	readonly activeChannelId?: ChannelId | null
}

/** The first write of a mount carries both fields; later ones only what changed since the last confirmed one. */
export const payloadOf = (model: Model): UpdatePayload | null => {
	const status = computedStatusOf(model)
	const { sent } = model
	const activeChannelId = reportedChannelIdOf(model)
	if (sent === null) return { status, activeChannelId }
	const isStatusChanged = sent.status !== status
	const isChannelChanged = sent.activeChannelId !== activeChannelId
	if (!isStatusChanged && !isChannelChanged) return null
	return {
		...(isStatusChanged ? { status } : {}),
		...(isChannelChanged ? { activeChannelId } : {}),
	}
}
