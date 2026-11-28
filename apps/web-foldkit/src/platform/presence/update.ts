// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Command, Component } from "@effect/ui"
import { ChannelId, UserId } from "@hazel/schema"
import { Duration, Effect, Schema } from "effect"
import { catchCommon } from "../../data/actions"
import { HazelRpc } from "../../rpc"
import { broadcastActivity } from "./activity"
import { Message } from "./message"
import {
	computedStatusOf,
	isAfkAt,
	type Model,
	payloadOf,
	PresenceStatus,
	reportedChannelIdOf,
	Sent,
	syncRetryDelayMs,
} from "./model"

// COMMANDS

/** Writes `status` and/or `activeChannelId`; on success the server holds `snapshot`. */
export class SendPresenceUpdate extends Command.Service<SendPresenceUpdate>()("presence/SendPresenceUpdate", {
	args: {
		userId: UserId,
		snapshot: Sent,
		status: Schema.optionalKey(PresenceStatus),
		activeChannelId: Schema.optionalKey(Schema.NullOr(ChannelId)),
	},
	success: Message,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(client) =>
				({ userId, snapshot, ...payload }) =>
					client("userPresenceStatus.update", payload).pipe(
						Effect.as(Message.SucceededSendPresenceUpdate({ userId, sent: snapshot })),
						catchCommon((reason) => Message.FailedSendPresenceUpdate({ userId, reason })),
					),
		),
	)
}

/** Waits out the backoff after a failed write. */
export const WaitSyncRetry = Command.make(
	"WaitSyncRetry",
	{ args: { userId: UserId, delayMs: Schema.Finite } },
	({ userId, delayMs }) =>
		Effect.sleep(Duration.millis(delayMs)).pipe(Effect.as(Message.ElapsedSyncRetry({ userId }))),
)

export class SendHeartbeat extends Command.Service<SendHeartbeat>()("presence/SendHeartbeat", {
	args: {},
	success: Message,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(client) => () =>
				client("userPresenceStatus.heartbeat", {}).pipe(
					Effect.as(Message.SucceededSendHeartbeat()),
					catchCommon((reason) => Message.FailedSendHeartbeat({ reason })),
				),
		),
	)
}

export const BroadcastActivity = Command.make(
	"BroadcastActivity",
	{ args: { atMs: Schema.Finite } },
	({ atMs }) => broadcastActivity(atMs).pipe(Effect.as(Component.noop)),
)

export type PresenceCommand =
	| ReturnType<typeof SendPresenceUpdate.make>
	| ReturnType<typeof WaitSyncRetry.make>
	| ReturnType<typeof SendHeartbeat.make>
	| ReturnType<typeof BroadcastActivity.make>

export interface Return {
	readonly model: Model
	readonly commands?: ReadonlyArray<PresenceCommand>
}

// UPDATE

const bumpSync = (model: Model): Model => ({
	...model,
	syncVersion: model.syncVersion + 1,
	isSyncPending: true,
})

/** Restarts the debounce on mount (a new user) and whenever the status or channel moved. */
const scheduleSync = (previous: Model, next: Model): Return => {
	const isDue =
		next.userId !== null &&
		(previous.userId !== next.userId ||
			computedStatusOf(previous) !== computedStatusOf(next) ||
			reportedChannelIdOf(previous) !== reportedChannelIdOf(next))
	return { model: isDue ? bumpSync(next) : next }
}

const withActivity = (model: Model, atMs: number): Model =>
	atMs <= model.lastActivityMs ? model : { ...model, lastActivityMs: atMs, isAfk: isAfkAt(atMs, atMs) }

/** `usePresence().setStatus`: the picked status wins over AFK until another is picked. */
export const pickStatus = (model: Model, status: PresenceStatus): Return =>
	scheduleSync(model, { ...model, manualStatus: status })

export const update = (model: Model, message: Message): Return =>
	Message.match(message, {
		ChangedContext: ({ userId, activeChannelId, nowMs }) => {
			// Leaving the layout unmounts the provider: the next mount sends a fresh initial update.
			const isSameUser = userId !== null && userId === model.userId
			const lastActivityMs = model.lastActivityMs === 0 ? nowMs : model.lastActivityMs
			return scheduleSync(model, {
				...model,
				userId,
				activeChannelId,
				lastActivityMs,
				isAfk: isAfkAt(lastActivityMs, nowMs),
				sent: isSameUser ? model.sent : null,
				failedSyncs: isSameUser ? model.failedSyncs : 0,
			})
		},
		ChangedWindowFocus: ({ isFocused }) => scheduleSync(model, { ...model, isWindowFocused: isFocused }),
		DetectedActivity: ({ atMs }) => {
			const result = scheduleSync(model, withActivity(model, atMs))
			return {
				model: result.model,
				commands: [...(result.commands ?? []), BroadcastActivity.make({ atMs })],
			}
		},
		ReceivedRemoteActivity: ({ atMs }) => scheduleSync(model, withActivity(model, atMs)),
		ReachedAfkTimeout: ({ nowMs }) =>
			scheduleSync(model, { ...model, isAfk: isAfkAt(model.lastActivityMs, nowMs) }),
		ElapsedSyncDebounce: ({ version }) => {
			if (version !== model.syncVersion || !model.isSyncPending) return { model }
			const settled: Model = { ...model, isSyncPending: false }
			const payload = model.userId === null ? null : payloadOf(model)
			if (model.userId === null || payload === null) return { model: settled }
			return {
				model: settled,
				commands: [
					SendPresenceUpdate.make({
						userId: model.userId,
						snapshot: {
							status: computedStatusOf(model),
							activeChannelId: reportedChannelIdOf(model),
						},
						...payload,
					}),
				],
			}
		},
		// `sent` moves only once the server has the write, so a failed one is retried, not forgotten.
		SucceededSendPresenceUpdate: ({ userId, sent }) =>
			userId === model.userId ? { model: { ...model, sent, failedSyncs: 0 } } : { model },
		FailedSendPresenceUpdate: ({ userId }) => {
			if (userId !== model.userId) return { model }
			const failedSyncs = model.failedSyncs + 1
			return {
				model: { ...model, failedSyncs },
				commands: [WaitSyncRetry.make({ userId, delayMs: syncRetryDelayMs(failedSyncs) })],
			}
		},
		ElapsedSyncRetry: ({ userId }) => (userId === model.userId ? { model: bumpSync(model) } : { model }),
		TickedHeartbeat: () =>
			model.isHeartbeatInFlight || model.userId === null
				? { model }
				: {
						model: { ...model, isHeartbeatInFlight: true },
						commands: [SendHeartbeat.make({})],
					},
		SucceededSendHeartbeat: () => ({ model: { ...model, isHeartbeatInFlight: false } }),
		// The next tick pings again; a missed heartbeat only ages `lastSeenAt` a little.
		FailedSendHeartbeat: () => ({ model: { ...model, isHeartbeatInFlight: false } }),
	})
