// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Command, Component } from "@effect/ui"
import { ChannelId, UserId } from "@hazel/schema"
import { Duration, Effect, Match, Schema } from "effect"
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
		version: Schema.Finite,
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
				({ userId, version, snapshot, ...payload }) =>
					client("userPresenceStatus.update", payload).pipe(
						Effect.as(Message.SucceededSendPresenceUpdate({ userId, version, sent: snapshot })),
						catchCommon((reason) =>
							Message.FailedSendPresenceUpdate({ userId, version, reason }),
						),
					),
		),
	)
}

/** Waits out the backoff after a failed write. */
export const WaitSyncRetry = Command.make(
	"WaitSyncRetry",
	{ args: { userId: UserId, version: Schema.Finite, delayMs: Schema.Finite } },
	({ userId, version, delayMs }) =>
		Effect.sleep(Duration.millis(delayMs)).pipe(Effect.as(Message.ElapsedSyncRetry({ userId, version }))),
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

/** `sync` moved to a state that needs a fresh version (a timer or a write to recognise). */
const withSync = (model: Model, sync: (version: number) => Model["sync"]): Model => {
	const version = model.syncVersion + 1
	return { ...model, syncVersion: version, sync: sync(version) }
}

const debounce = (model: Model): Model => withSync(model, (version) => ({ _tag: "Debouncing", version }))

/**
 * A change to send: (re)start the debounce, or, while a write is in flight, mark it dirty so the
 * latest state goes out once it lands. While retrying, the retry sends the latest state anyway.
 */
const markChanged = (model: Model): Model =>
	Match.value(model.sync).pipe(
		Match.tagsExhaustive({
			Idle: () => debounce(model),
			Debouncing: () => debounce(model),
			Sending: (sending) => ({ ...model, sync: { ...sending, dirty: true } }),
			Retrying: () => model,
		}),
	)

/** Sends whatever the server lacks, as the write `failures` failed writes in a row precede. */
const send = (model: Model, failures: number): Return => {
	const payload = model.userId === null ? null : payloadOf(model)
	if (model.userId === null || payload === null) return { model: { ...model, sync: { _tag: "Idle" } } }
	const snapshot: Sent = { status: computedStatusOf(model), activeChannelId: reportedChannelIdOf(model) }
	const next = withSync(model, (version) => ({
		_tag: "Sending",
		version,
		snapshot,
		dirty: false,
		failures,
	}))
	return {
		model: next,
		commands: [
			SendPresenceUpdate.make({
				userId: model.userId,
				version: next.syncVersion,
				snapshot,
				...payload,
			}),
		],
	}
}

/** The write `version` for `userId`, unless a later state replaced it. */
const currentSending = (model: Model, userId: UserId, version: number) =>
	userId === model.userId && model.sync._tag === "Sending" && model.sync.version === version
		? model.sync
		: undefined

/** The backoff `version` for `userId`, unless a later state replaced it. */
const currentRetrying = (model: Model, userId: UserId, version: number) =>
	userId === model.userId && model.sync._tag === "Retrying" && model.sync.version === version
		? model.sync
		: undefined

/** Restarts the debounce on mount (a new user) and whenever the status or channel moved. */
const scheduleSync = (previous: Model, next: Model): Return => {
	if (next.userId === null) return { model: { ...next, sync: { _tag: "Idle" } } }
	if (previous.userId !== next.userId) return { model: debounce({ ...next, sync: { _tag: "Idle" } }) }
	const isChanged =
		computedStatusOf(previous) !== computedStatusOf(next) ||
		reportedChannelIdOf(previous) !== reportedChannelIdOf(next)
	return { model: isChanged ? markChanged(next) : next }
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
		ElapsedSyncDebounce: ({ version }) =>
			model.sync._tag === "Debouncing" && model.sync.version === version ? send(model, 0) : { model },
		// `sent` moves only once the server has the write, so a failed one is retried, not forgotten.
		SucceededSendPresenceUpdate: ({ userId, version, sent }) => {
			const sending = currentSending(model, userId, version)
			if (sending === undefined) return { model }
			const landed: Model = { ...model, sent, sync: { _tag: "Idle" } }
			return { model: sending.dirty ? debounce(landed) : landed }
		},
		FailedSendPresenceUpdate: ({ userId, version }) => {
			const sending = currentSending(model, userId, version)
			if (sending === undefined) return { model }
			const failures = sending.failures + 1
			const next = withSync(model, (retry) => ({ _tag: "Retrying", version: retry, failures }))
			return {
				model: next,
				commands: [
					WaitSyncRetry.make({
						userId,
						version: next.syncVersion,
						delayMs: syncRetryDelayMs(failures),
					}),
				],
			}
		},
		ElapsedSyncRetry: ({ userId, version }) => {
			const retrying = currentRetrying(model, userId, version)
			return retrying === undefined ? { model } : send(model, retrying.failures)
		},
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
