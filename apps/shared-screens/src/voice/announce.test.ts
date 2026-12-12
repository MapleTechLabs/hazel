import { VOICE_HEARTBEAT_MS } from "@hazel/domain/rpc"
import { ChannelId } from "@hazel/schema"
import { HazelRpc } from "@hazel/client-data"
import { Duration, Effect, Fiber, Layer, Option, Stream } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, test } from "vitest"
import { CallHost, quietCallHost } from "./host"
import { announce, announcedChannelOf, VoiceAnnouncer, type VoicePresenceSender } from "./announce"

const general = ChannelId.make("00000000-0000-4000-8000-000000000001")

/** A sender that records what it was asked, in order. */
const recording = () => {
	const sent: Array<string> = []
	const sender: VoicePresenceSender = {
		here: (channelId) => Effect.sync(() => void sent.push(`here ${channelId}`)),
		gone: (channelId) => Effect.sync(() => void sent.push(`gone ${channelId}`)),
	}
	return { sent, sender }
}

/** On a clock the test moves. */
const run = <A>(effect: Effect.Effect<A>) => Effect.runPromise(effect.pipe(Effect.provide(TestClock.layer())))

const beats = (count: number) => Array.from({ length: count }, () => `here ${general}`)

describe("announcedChannelOf", () => {
	test("no call, or one still joining, is not announced", () => {
		expect(announcedChannelOf(null)).toBeNull()
		expect(announcedChannelOf({ channelId: general, phase: "Joining" })).toBeNull()
	})

	test("a connected call is, and stays so while it reconnects", () => {
		expect(announcedChannelOf({ channelId: general, phase: "Connected" })).toBe(general)
		expect(announcedChannelOf({ channelId: general, phase: "Reconnecting" })).toBe(general)
	})
})

describe("announce", () => {
	test("says here at once, then on every beat", () =>
		run(
			Effect.gen(function* () {
				const { sent, sender } = recording()
				const fiber = yield* Effect.forkChild(Stream.runDrain(announce(sender, general)))
				yield* TestClock.adjust(Duration.zero)
				expect(sent).toEqual(beats(1))

				// Nothing between beats.
				yield* TestClock.adjust(Duration.millis(VOICE_HEARTBEAT_MS - 1))
				expect(sent).toEqual(beats(1))
				yield* TestClock.adjust(Duration.millis(1))
				expect(sent).toEqual(beats(2))
				yield* TestClock.adjust(Duration.millis(VOICE_HEARTBEAT_MS * 3))
				expect(sent).toEqual(beats(5))
				yield* Fiber.interrupt(fiber)
			}),
		))

	test("says gone once when the call ends, and nothing after", () =>
		run(
			Effect.gen(function* () {
				const { sent, sender } = recording()
				const fiber = yield* Effect.forkChild(Stream.runDrain(announce(sender, general)))
				yield* TestClock.adjust(Duration.zero)
				yield* Fiber.interrupt(fiber)
				yield* TestClock.adjust(Duration.millis(VOICE_HEARTBEAT_MS * 2))
				expect(sent).toEqual([...beats(1), `gone ${general}`])
			}),
		))

	test("a goodbye that hangs does not hold up what ended the call", () =>
		run(
			Effect.gen(function* () {
				const { sent, sender } = recording()
				const fiber = yield* Effect.forkChild(
					Stream.runDrain(announce({ here: sender.here, gone: () => Effect.never }, general)),
				)
				yield* TestClock.adjust(Duration.zero)
				// Returns although `gone` never answers.
				yield* Fiber.interrupt(fiber)
				expect(sent).toEqual(beats(1))
			}),
		))

	test("a beat that fails to land does not stop the next", () =>
		run(
			Effect.gen(function* () {
				const { sent, sender } = recording()
				let calls = 0
				const fiber = yield* Effect.forkChild(
					Stream.runDrain(
						announce(
							{
								// As the real sender: a failure is logged and swallowed.
								here: (channelId) =>
									Effect.suspend(() =>
										++calls === 1
											? Effect.fail("offline").pipe(Effect.catch(() => Effect.void))
											: sender.here(channelId),
									),
								gone: sender.gone,
							},
							general,
						),
					),
				)
				yield* TestClock.adjust(Duration.millis(VOICE_HEARTBEAT_MS))
				expect(sent).toEqual(beats(1))
				yield* Fiber.interrupt(fiber)
			}),
		))
})

describe("VoiceAnnouncer", () => {
	/** A session store and an RPC client that record what they are given. */
	const harness = (stored: string | null) => {
		const store = new Map<string, string>(stored === null ? [] : [["hazel.voice.presence", stored]])
		const host = CallHost.of({
			...quietCallHost,
			announced: {
				read: Effect.sync(() => Option.fromNullishOr(store.get("hazel.voice.presence"))),
				write: (text) => Effect.sync(() => void store.set("hazel.voice.presence", text)),
			},
		})
		const calls: Array<{ readonly tag: string; readonly payload: unknown }> = []
		// SAFETY: the announcer only calls the client as a function of (tag, payload).
		const rpc = ((tag: string, payload: unknown) =>
			Effect.sync(() => void calls.push({ tag, payload }))) as unknown as HazelRpc["Service"]
		const layer = VoiceAnnouncer.layer.pipe(
			Layer.provide(Layer.mergeAll(Layer.succeed(HazelRpc, rpc), Layer.succeed(CallHost, host))),
		)
		return { store, calls, layer }
	}

	test("after a reload in a call, takes back the entry the last page left, under the same id", async () => {
		const { calls, layer, store } = harness(JSON.stringify({ clientId: "tab-1", channelId: general }))
		await Effect.runPromise(Effect.provide(Effect.andThen(VoiceAnnouncer, Effect.yieldNow), layer))
		expect(calls).toEqual([{ tag: "voice.leave", payload: { channelId: general, clientId: "tab-1" } }])
		expect(JSON.parse(store.get("hazel.voice.presence") ?? "null")).toEqual({
			clientId: "tab-1",
			channelId: null,
		})
	})

	test("a fresh tab says nothing on start, and remembers the call it announces", async () => {
		const { calls, layer, store } = harness(null)
		await Effect.runPromise(
			Effect.provide(
				Effect.flatMap(VoiceAnnouncer, (sender) => sender.here(general)),
				layer,
			),
		)
		expect(calls.map((call) => call.tag)).toEqual(["voice.heartbeat"])
		expect(JSON.parse(store.get("hazel.voice.presence") ?? "null")).toMatchObject({ channelId: general })
	})
})
