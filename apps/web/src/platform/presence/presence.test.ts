import { ChannelId, UserId } from "@hazel/schema"
import { Schema } from "effect"
import { describe, expect, test } from "vitest"
import { chatChannelIdOf, routeOfPath } from "../../route"
import { Command, given, message, model, story } from "../../test/story"
import { Message } from "./message"
import { AFK_TIMEOUT_MS, init, type Model, type PresenceStatus, syncRetryDelayMs } from "./model"
import { BroadcastActivity, SendHeartbeat, SendPresenceUpdate, update, WaitSyncRetry } from "./update"

/** Behavioral parity of `usePresenceEffects`: the initial write, debounced diffs, AFK and heartbeat. */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const ada = Schema.decodeSync(UserId)(uuid(1))
const general = Schema.decodeSync(ChannelId)(uuid(2))
const random = Schema.decodeSync(ChannelId)(uuid(3))
const T0 = 1_700_000_000_000

const mount = (activeChannelId: ChannelId | null = general) =>
	Message.ChangedContext({ userId: ada, activeChannelId, nowMs: T0 })

/** Mounted, with the initial update already confirmed. */
const synced = (overrides: Partial<Model> = {}): Model => ({
	...init(),
	userId: ada,
	activeChannelId: general,
	lastActivityMs: T0,
	sent: { status: "online", activeChannelId: general },
	syncVersion: 1,
	...overrides,
})

const snapshot = (status: PresenceStatus, activeChannelId: ChannelId | null) => ({ status, activeChannelId })

/** The write `version` for `payload`, holding `snapshot` once it lands. */
const send = (
	state: { status: PresenceStatus; activeChannelId: ChannelId | null },
	payload: { status?: PresenceStatus; activeChannelId?: ChannelId | null },
	version: number,
) => SendPresenceUpdate.make({ userId: ada, version, snapshot: state, ...payload })

const confirmed = (state: { status: PresenceStatus; activeChannelId: ChannelId | null }, version: number) =>
	Message.SucceededSendPresenceUpdate({ userId: ada, version, sent: state })

const failed = (version: number) =>
	Message.FailedSendPresenceUpdate({ userId: ada, version, reason: "Offline" })

describe("initial update", () => {
	test("mounting writes status and channel once, after the 300ms debounce", () => {
		const state = snapshot("online", general)
		story(
			update,
			given(init()),
			message(mount()),
			Command.expectNone(),
			model((m) => expect(m.sync).toEqual({ _tag: "Debouncing", version: 1 })),
			message(Message.ElapsedSyncDebounce({ version: 1 })),
			Command.expectExact(send(state, { status: "online", activeChannelId: general }, 2)),
			model((m) => expect(m.sent).toBeNull()),
			Command.resolve(SendPresenceUpdate, confirmed(state, 2)),
			model((m) => expect([m.sent, m.sync]).toEqual([state, { _tag: "Idle" }])),
		)
	})

	test("outside a channel the initial update carries a null channel", () => {
		const state = snapshot("online", null)
		story(
			update,
			given(init()),
			message(mount(null)),
			message(Message.ElapsedSyncDebounce({ version: 1 })),
			Command.expectExact(send(state, { status: "online", activeChannelId: null }, 2)),
			Command.resolve(SendPresenceUpdate, confirmed(state, 2)),
		)
	})

	test("a change inside the debounce window restarts it; only the latest timer writes", () => {
		const state = snapshot("online", random)
		story(
			update,
			given(init()),
			message(mount()),
			message(Message.ChangedContext({ userId: ada, activeChannelId: random, nowMs: T0 + 100 })),
			message(Message.ElapsedSyncDebounce({ version: 1 })),
			Command.expectNone(),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(state, { status: "online", activeChannelId: random }, 3)),
			Command.resolve(SendPresenceUpdate, confirmed(state, 3)),
		)
	})

	test("leaving the org layout and coming back writes a fresh initial update", () => {
		const state = snapshot("online", general)
		story(
			update,
			given(synced()),
			message(Message.ChangedContext({ userId: null, activeChannelId: null, nowMs: T0 })),
			Command.expectNone(),
			model((m) => expect(m.sync).toEqual({ _tag: "Idle" })),
			message(mount()),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(state, { status: "online", activeChannelId: general }, 3)),
			Command.resolve(SendPresenceUpdate, confirmed(state, 3)),
		)
	})
})

describe("later updates send only what changed", () => {
	test("switching channels sends the channel alone", () => {
		const state = snapshot("online", random)
		story(
			update,
			given(synced()),
			message(Message.ChangedContext({ userId: ada, activeChannelId: random, nowMs: T0 })),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(state, { activeChannelId: random }, 3)),
			Command.resolve(SendPresenceUpdate, confirmed(state, 3)),
		)
	})

	test("15 minutes without activity flips to away; the next input flips back and is broadcast", () => {
		const afkAt = T0 + AFK_TIMEOUT_MS
		const away = snapshot("away", general)
		const online = snapshot("online", general)
		story(
			update,
			given(synced()),
			message(Message.ReachedAfkTimeout({ nowMs: afkAt })),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(away, { status: "away" }, 3)),
			Command.resolve(SendPresenceUpdate, confirmed(away, 3)),
			message(Message.DetectedActivity({ atMs: afkAt + 5 })),
			Command.expectExact(BroadcastActivity.make({ atMs: afkAt + 5 })),
			Command.complete(BroadcastActivity),
			message(Message.ElapsedSyncDebounce({ version: 4 })),
			Command.expectExact(send(online, { status: "online" }, 5)),
			Command.resolve(SendPresenceUpdate, confirmed(online, 5)),
		)
	})

	test("an early AFK timer (activity moved the deadline) changes nothing", () => {
		story(
			update,
			given(synced()),
			message(Message.ElapsedSyncDebounce({ version: 1 })),
			Command.expectNone(),
			message(Message.ReachedAfkTimeout({ nowMs: T0 + AFK_TIMEOUT_MS - 1 })),
			Command.expectNone(),
			model((m) => expect(m.isAfk).toBe(false)),
		)
	})

	test("activity from another tab counts, but never moves the clock backwards", () => {
		const online = snapshot("online", general)
		story(
			update,
			given(synced({ isAfk: true, sent: { status: "away", activeChannelId: general } })),
			message(Message.ReceivedRemoteActivity({ atMs: T0 - 10 })),
			Command.expectNone(),
			message(Message.ReceivedRemoteActivity({ atMs: T0 + AFK_TIMEOUT_MS + 1 })),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(online, { status: "online" }, 3)),
			Command.resolve(SendPresenceUpdate, confirmed(online, 3)),
		)
	})
})

// One write at a time: a change while a write is in flight waits for it, then goes out, so the
// confirmed state never describes an earlier write that happened to answer last.
describe("a change while a write is in flight", () => {
	test("is sent after the write lands, even when it returns to the confirmed channel", () => {
		const atRandom = snapshot("online", random)
		const atGeneral = snapshot("online", general)
		story(
			update,
			given(synced()),
			message(Message.ChangedContext({ userId: ada, activeChannelId: random, nowMs: T0 })),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(atRandom, { activeChannelId: random }, 3)),
			message(Message.ChangedContext({ userId: ada, activeChannelId: general, nowMs: T0 + 50 })),
			model((m) =>
				expect(m.sync).toEqual({
					_tag: "Sending",
					version: 3,
					snapshot: atRandom,
					dirty: true,
					failures: 0,
				}),
			),
			Command.resolve(SendPresenceUpdate, confirmed(atRandom, 3)),
			model((m) => expect([m.sent, m.sync]).toEqual([atRandom, { _tag: "Debouncing", version: 4 }])),
			message(Message.ElapsedSyncDebounce({ version: 4 })),
			Command.expectExact(send(atGeneral, { activeChannelId: general }, 5)),
			Command.resolve(SendPresenceUpdate, confirmed(atGeneral, 5)),
			model((m) => expect(m.sent).toEqual(atGeneral)),
		)
	})

	test("starts no second write and no debounce", () => {
		const atRandom = snapshot("online", random)
		story(
			update,
			given(synced()),
			message(Message.ChangedContext({ userId: ada, activeChannelId: random, nowMs: T0 })),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(atRandom, { activeChannelId: random }, 3)),
			message(Message.ChangedWindowFocus({ isFocused: false })),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(atRandom, { activeChannelId: random }, 3)),
			model((m) => expect(m.sync._tag).toBe("Sending")),
			Command.resolve(SendPresenceUpdate, confirmed(atRandom, 3)),
		)
	})

	test("a write that lands with nothing changed meanwhile goes idle", () => {
		const atRandom = snapshot("online", random)
		story(
			update,
			given(synced()),
			message(Message.ChangedContext({ userId: ada, activeChannelId: random, nowMs: T0 })),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.resolve(SendPresenceUpdate, confirmed(atRandom, 3)),
			model((m) => expect(m.sync).toEqual({ _tag: "Idle" })),
		)
	})
})

// The server skips notifications for the channel a user is reading, so a background window must
// not claim one: otherwise messages there never notify or play a sound.
describe("window focus", () => {
	test("losing focus reports no channel; regaining it reports the route channel again", () => {
		const blurred = snapshot("online", null)
		const back = snapshot("online", general)
		story(
			update,
			given(synced()),
			message(Message.ChangedWindowFocus({ isFocused: false })),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(blurred, { activeChannelId: null }, 3)),
			Command.resolve(SendPresenceUpdate, confirmed(blurred, 3)),
			message(Message.ChangedWindowFocus({ isFocused: true })),
			message(Message.ElapsedSyncDebounce({ version: 4 })),
			Command.expectExact(send(back, { activeChannelId: general }, 5)),
			Command.resolve(SendPresenceUpdate, confirmed(back, 5)),
		)
	})

	test("switching channels in a background window reports nothing until it is focused", () => {
		const back = snapshot("online", random)
		story(
			update,
			given(synced({ isWindowFocused: false, sent: snapshot("online", null) })),
			message(Message.ChangedContext({ userId: ada, activeChannelId: random, nowMs: T0 })),
			Command.expectNone(),
			model((m) => expect(m.sync).toEqual({ _tag: "Idle" })),
			message(Message.ChangedWindowFocus({ isFocused: true })),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(back, { activeChannelId: random }, 3)),
			Command.resolve(SendPresenceUpdate, confirmed(back, 3)),
		)
	})

	test("mounting in a background window writes a null channel", () => {
		const state = snapshot("online", null)
		story(
			update,
			given<Model, Message>({ ...init(), isWindowFocused: false }),
			message(mount()),
			message(Message.ElapsedSyncDebounce({ version: 1 })),
			Command.expectExact(send(state, { status: "online", activeChannelId: null }, 2)),
			Command.resolve(SendPresenceUpdate, confirmed(state, 2)),
		)
	})
})

// P0: a failed write used to leave `sent` claiming the new status, so nothing ever re-sent it.
describe("a failed write", () => {
	const busyPending = () =>
		synced({ manualStatus: "busy", sync: { _tag: "Debouncing", version: 2 }, syncVersion: 2 })

	test("keeps the confirmed state and re-syncs after a backoff until the server has it", () => {
		const busy = snapshot("busy", general)
		story(
			update,
			given(busyPending()),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.expectExact(send(busy, { status: "busy" }, 3)),
			Command.resolve(SendPresenceUpdate, failed(3)),
			model((m) => {
				expect(m.sent).toEqual(snapshot("online", general))
				expect(m.sync).toEqual({ _tag: "Retrying", version: 4, failures: 1 })
			}),
			Command.expectExact(
				WaitSyncRetry.make({ userId: ada, version: 4, delayMs: syncRetryDelayMs(1) }),
			),
			Command.resolve(WaitSyncRetry, Message.ElapsedSyncRetry({ userId: ada, version: 4 })),
			Command.expectExact(send(busy, { status: "busy" }, 5)),
			Command.resolve(SendPresenceUpdate, confirmed(busy, 5)),
			model((m) => expect([m.sent, m.sync]).toEqual([busy, { _tag: "Idle" }])),
		)
	})

	test("each failure counts once, and the retry sends the state as of then", () => {
		const busyRandom = snapshot("busy", random)
		story(
			update,
			given(busyPending()),
			message(Message.ElapsedSyncDebounce({ version: 2 })),
			Command.resolve(SendPresenceUpdate, failed(3)),
			// A change while retrying waits for the retry instead of hammering the server.
			message(Message.ChangedContext({ userId: ada, activeChannelId: random, nowMs: T0 })),
			model((m) => expect(m.sync).toEqual({ _tag: "Retrying", version: 4, failures: 1 })),
			Command.resolve(WaitSyncRetry, Message.ElapsedSyncRetry({ userId: ada, version: 4 })),
			Command.expectExact(send(busyRandom, { status: "busy", activeChannelId: random }, 5)),
			Command.resolve(SendPresenceUpdate, failed(5)),
			Command.expectExact(
				WaitSyncRetry.make({ userId: ada, version: 6, delayMs: syncRetryDelayMs(2) }),
			),
			model((m) => expect(m.sync).toEqual({ _tag: "Retrying", version: 6, failures: 2 })),
			// A repeated answer for the write that already failed changes nothing.
			message(failed(5)),
			model((m) => expect(m.sync).toEqual({ _tag: "Retrying", version: 6, failures: 2 })),
		)
	})

	test("backs off, doubling up to a cap", () => {
		expect([1, 2, 3].map(syncRetryDelayMs)).toEqual([2_000, 4_000, 8_000])
		expect(syncRetryDelayMs(20)).toBe(60_000)
	})

	test("a result or retry for a previous mount or state is ignored", () => {
		const other = Schema.decodeSync(UserId)(uuid(9))
		story(
			update,
			given(synced()),
			message(
				Message.SucceededSendPresenceUpdate({
					userId: other,
					version: 1,
					sent: snapshot("dnd", null),
				}),
			),
			model((m) => expect(m.sent).toEqual(snapshot("online", general))),
			message(Message.FailedSendPresenceUpdate({ userId: other, version: 1, reason: "Offline" })),
			Command.expectNone(),
			message(Message.ElapsedSyncRetry({ userId: ada, version: 1 })),
			Command.expectNone(),
			message(confirmed(snapshot("dnd", null), 1)),
			model((m) => expect(m.sent).toEqual(snapshot("online", general))),
		)
	})
})

describe("heartbeat", () => {
	test("a tick pings unless the previous ping is still in flight", () => {
		story(
			update,
			given(synced()),
			message(Message.TickedHeartbeat()),
			Command.expectExact(SendHeartbeat.make({})),
			Command.resolve(SendHeartbeat, Message.FailedSendHeartbeat({ reason: "Offline" })),
			model((m) => expect(m.isHeartbeatInFlight).toBe(false)),
		)
		story(
			update,
			given(synced({ isHeartbeatInFlight: true })),
			message(Message.TickedHeartbeat()),
			Command.expectNone(),
		)
	})
})

describe("currentChannelIdAtom", () => {
	const routeOf = routeOfPath

	test("is the route's channel, on any tab of the channel", () => {
		expect(chatChannelIdOf(routeOf(`/hazel/chat/${general}`))).toBe(general)
		expect(chatChannelIdOf(routeOf(`/hazel/chat/${general}/files/media`))).toBe(general)
		expect(chatChannelIdOf(routeOf("/hazel/chat"))).toBeNull()
		expect(chatChannelIdOf(routeOf("/hazel/settings"))).toBeNull()
	})
})
