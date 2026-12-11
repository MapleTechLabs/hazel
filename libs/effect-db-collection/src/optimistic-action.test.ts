import { Effect, Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createEffectCollection } from "./collection"
import { SyncHub } from "./hub"
import { optimisticAction } from "./optimistic-action"
import { silentServices } from "./runtime"
import { fakeSockets } from "./testing/fake-websocket"

const Channel = Schema.Struct({ id: Schema.String, name: Schema.String })

class CreateFailed extends Schema.TaggedError<CreateFailed, { readonly brand: unique symbol }>()(
	"CreateFailed",
	{},
) {}

const hubs: Array<SyncHub> = []
let count = 0

afterEach(() => {
	for (const hub of hubs.splice(0)) hub.close()
})

const setup = async () => {
	const sockets = fakeSockets()
	const hub = new SyncHub({
		baseUrl: "https://sync.test",
		getToken: async () => "token",
		WebSocket: sockets.WebSocket,
		releaseGraceMs: 0,
		services: silentServices,
	})
	hubs.push(hub)
	const channels = createEffectCollection({
		id: `channels-${++count}`,
		table: "channels",
		schema: Channel,
		getKey: (row) => row.id,
		hub,
		sources: ["org:a"],
	})
	const ready = channels.preload()
	await vi.waitFor(() => expect(sockets.latest("/sync/org/a")).toBeDefined())
	const socket = sockets.latest("/sync/org/a")!
	socket.snapshot(1, { channels: [] })
	await ready
	return { channels, socket }
}

describe("optimisticAction", () => {
	it("applies at once, then keeps the synced row once the source passes the txid", async () => {
		const { channels, socket } = await setup()
		const create = optimisticAction({
			collections: [channels],
			onMutate: (name: string) => {
				channels.insert({ id: "c1", name })
				return { id: "c1" }
			},
			mutate: () =>
				Effect.sync(() => {
					// The server commits the write and its stream follows.
					setTimeout(
						() => socket.commit(2, { channels: { upserts: [{ id: "c1", name: "general" }] } }),
						5,
					)
					return { data: "ok", transactionId: "org:a:2" }
				}),
		})
		const running = Effect.runPromise(create("general"))
		expect(channels.get("c1")).toMatchObject({ name: "general" })
		const result = await running
		expect(result).toMatchObject({ data: "ok", transactionId: "org:a:2", mutateResult: { id: "c1" } })
		expect(channels.get("c1")).toMatchObject({ name: "general", $hasPendingWrites: false })
	})

	it("dies at once when onMutate changes nothing (TanStack would never run the mutation)", async () => {
		const { channels } = await setup()
		const mutate = vi.fn(() => Effect.succeed({ data: "ok", transactionId: "org:a:2" }))
		const noop = optimisticAction({ collections: [channels], onMutate: () => ({}), mutate })
		const exit = await Effect.runPromiseExit(noop(undefined))
		expect(exit._tag).toBe("Failure")
		expect(String(exit)).toContain("onMutate changed no collection")
		expect(mutate).not.toHaveBeenCalled()
	})

	it("rolls back and keeps the typed failure when mutate fails", async () => {
		const { channels } = await setup()
		const phases: Array<string> = []
		const create = optimisticAction({
			collections: [channels],
			onMutate: () => {
				channels.insert({ id: "c1", name: "x" })
				return {}
			},
			mutate: () => Effect.fail(new CreateFailed()),
			onPhase: (phase) => phases.push(phase._tag),
		})
		const error = await Effect.runPromise(Effect.flip(create(undefined)))
		expect(error._tag).toBe("CreateFailed")
		expect(phases).toEqual(["Applied", "RpcFailed"])
		expect(channels.has("c1")).toBe(false)
	})

	it("keeps the optimistic row when the sync times out after the server committed, until the stream confirms it", async () => {
		const { channels, socket } = await setup()
		const phases: Array<string> = []
		const create = optimisticAction({
			collections: { channels },
			onMutate: () => {
				channels.insert({ id: "c1", name: "x" })
				return {}
			},
			mutate: () => Effect.succeed({ data: null, transactionId: "org:a:2" }),
			syncTimeout: 30,
			onPhase: (phase) => phases.push(phase._tag),
		})
		const error = await Effect.runPromise(Effect.flip(create(undefined)))
		// Delivered, the sync lags: the caller hears so, the row stays.
		expect(error).toMatchObject({ _tag: "SyncError", txid: "org:a:2", collectionName: "channels" })
		expect((error as { cause?: { _tag?: string } }).cause?._tag).toBe("TxIdTimeoutError")
		expect(phases).toEqual(["Applied", "Sent", "Lagging"])
		expect(channels.get("c1")).toMatchObject({ name: "x", $hasPendingWrites: true })
		// The stream catches up: the row is the synced one, no flicker in between.
		socket.commit(2, { channels: { upserts: [{ id: "c1", name: "x" }] } })
		await vi.waitFor(() => expect(phases.at(-1)).toBe("Confirmed"))
		await vi.waitFor(() => expect(channels.get("c1")).toMatchObject({ $hasPendingWrites: false }))
	})

	it("an onPhase observer that throws changes nothing: a committed write still confirms", async () => {
		const { channels, socket } = await setup()
		const phases: Array<string> = []
		const create = optimisticAction({
			collections: { channels },
			onMutate: () => {
				channels.insert({ id: "c2", name: "y" })
				return {}
			},
			mutate: () => Effect.succeed({ data: null, transactionId: "org:a:2" }),
			onPhase: (phase) => {
				phases.push(phase._tag)
				if (phase._tag === "Sent") throw new Error("observer broke")
			},
		})
		const run = Effect.runPromise(create(undefined))
		await vi.waitFor(() => expect(phases).toContain("Sent"))
		socket.commit(2, { channels: { upserts: [{ id: "c2", name: "y" }] } })
		await run
		expect(phases).toEqual(["Applied", "Sent", "Confirmed"])
		expect(channels.get("c2")).toMatchObject({ name: "y", $hasPendingWrites: false })
	})

	it("a toggle after a lagging one reads the optimistic state, so it ends where the server does", async () => {
		const { channels, socket } = await setup()
		let seq = 1
		const toggle = optimisticAction({
			collections: [channels],
			onMutate: () => {
				if (channels.has("c1")) {
					channels.delete("c1")
					return { created: false }
				}
				channels.insert({ id: "c1", name: "r" })
				return { created: true }
			},
			mutate: (_: undefined, ctx) =>
				Effect.succeed({ data: ctx.mutateResult.created, transactionId: `org:a:${++seq}` }),
			syncTimeout: 20,
		})
		await Effect.runPromise(Effect.flip(toggle(undefined)))
		expect(channels.has("c1")).toBe(true)
		// The second toggle sees the kept row and deletes it, as the server will.
		const second = Effect.runPromise(Effect.flip(toggle(undefined)))
		expect(channels.has("c1")).toBe(false)
		await second
		socket.commit(2, { channels: { upserts: [{ id: "c1", name: "r" }] } })
		socket.commit(3, { channels: { deletes: ["c1"] } })
		await vi.waitFor(() => expect(channels.has("c1")).toBe(false))
		await new Promise((resolve) => setTimeout(resolve, 10))
		expect(channels.has("c1")).toBe(false)
	})

	it("rolls back when the sync fails for a reason other than a timeout (the source refused)", async () => {
		const { channels, socket } = await setup()
		const phases: Array<string> = []
		const create = optimisticAction({
			collections: { channels },
			onMutate: () => {
				channels.insert({ id: "c1", name: "x" })
				return {}
			},
			mutate: () =>
				Effect.sync(() => {
					setTimeout(() => socket.serverClose(4003, "forbidden"), 5)
					return { data: null, transactionId: "org:a:99" }
				}),
			onPhase: (phase) => phases.push(phase._tag),
		})
		const error = await Effect.runPromise(Effect.flip(create(undefined)))
		expect(error).toMatchObject({ _tag: "SyncError", txid: "org:a:99" })
		expect((error as { cause?: { _tag?: string } }).cause?._tag).toBe("AwaitTxIdError")
		expect(phases).toEqual(["Applied", "Sent", "SyncFailed"])
		expect(channels.has("c1")).toBe(false)
	})
})
