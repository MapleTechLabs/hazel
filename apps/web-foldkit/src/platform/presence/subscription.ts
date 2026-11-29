// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Subscription } from "@effect/ui"
import { ChannelId, UserId } from "@hazel/schema"
import { Clock, Duration, Effect, Stream } from "effect"
import { localActivity, remoteActivity, windowFocus } from "./activity"
import { Message } from "./message"
import { AFK_TIMEOUT_MS, HEARTBEAT_INTERVAL, type Model, SYNC_DEBOUNCE } from "./model"

/** What the root hands presence: the org layout's user (null outside it) and the route channel. */
export interface Input {
	readonly model: Model
	readonly userId: UserId | null
	readonly activeChannelId: ChannelId | null
}

const whileRunning = <A>(isRunning: boolean, stream: Stream.Stream<A>): Stream.Stream<A> =>
	isRunning ? stream : Stream.empty

export const subscriptions = (input: Input): ReadonlyArray<Subscription.Subscription<Message>> => {
	const isRunning = input.model.userId !== null
	const deadlineMs = isRunning && !input.model.isAfk ? input.model.lastActivityMs + AFK_TIMEOUT_MS : null
	return [
		// The provider mounting, unmounting or the route channel changing.
		Subscription.make(
			"presenceContext",
			[input.userId, input.activeChannelId],
			([userId, activeChannelId]) =>
				Stream.fromEffect(
					Clock.currentTimeMillis.pipe(
						Effect.map((nowMs) =>
							Message.ChangedContext({
								userId: userId === null ? null : UserId.make(userId),
								activeChannelId:
									activeChannelId === null ? null : ChannelId.make(activeChannelId),
								nowMs,
							}),
						),
					),
				),
		),
		Subscription.make("presenceWindowFocus", [isRunning], ([running]) =>
			whileRunning(
				running,
				windowFocus.pipe(Stream.map((isFocused) => Message.ChangedWindowFocus({ isFocused }))),
			),
		),
		Subscription.make("presenceLocalActivity", [isRunning], ([running]) =>
			whileRunning(
				running,
				localActivity.pipe(Stream.map((atMs) => Message.DetectedActivity({ atMs }))),
			),
		),
		Subscription.make("presenceRemoteActivity", [isRunning], ([running]) =>
			whileRunning(
				running,
				remoteActivity.pipe(Stream.map((atMs) => Message.ReceivedRemoteActivity({ atMs }))),
			),
		),
		// One timer for the latest activity's AFK deadline, instead of legacy's 5s polling.
		Subscription.make("presenceAfkTimeout", [deadlineMs], ([deadline]) =>
			deadline === null
				? Stream.empty
				: Stream.fromEffect(
						Clock.currentTimeMillis.pipe(
							Effect.flatMap((nowMs) =>
								Effect.sleep(Duration.millis(Math.max(0, deadline - nowMs))),
							),
							Effect.andThen(Clock.currentTimeMillis),
							Effect.map((nowMs) => Message.ReachedAfkTimeout({ nowMs })),
						),
					),
		),
		// The 300ms debounce before each `userPresenceStatus.update`; a new version restarts it.
		Subscription.make(
			"presenceSyncDebounce",
			[input.model.isSyncPending ? input.model.syncVersion : null],
			([version]) =>
				version === null
					? Stream.empty
					: Stream.fromEffect(
							Effect.sleep(SYNC_DEBOUNCE).pipe(
								Effect.as(Message.ElapsedSyncDebounce({ version })),
							),
						),
		),
		// `heartbeatAtom`: every 15s while running.
		Subscription.make("presenceHeartbeat", [isRunning], ([running]) =>
			whileRunning(
				running,
				Stream.tick(HEARTBEAT_INTERVAL).pipe(Stream.map(() => Message.TickedHeartbeat())),
			),
		),
	]
}
