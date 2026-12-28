import { KeyValue } from "@hazel/client-data/platform"
import { ChannelId, UserId } from "@hazel/schema"
import { PaletteStorage } from "@hazel/shared-screens/palette/CommandPalette"
import { Effect, Layer } from "effect"
import { afterAll, beforeEach, describe, expect, it } from "vitest"
import type { AppShell } from "./shell"

const globals = globalThis as { __native?: { shell: Partial<AppShell> } }
globals.__native = {
	shell: {
		server: { app: "https://app.hazel.sh", api: "https://api.hazel.sh", cdn: null, isDefault: true },
	},
}
afterAll(() => {
	delete globals.__native
})

const { forgetPaletteRecents, paletteStorageLayer } = await import("./palette")

const stored = new Map<string, string>()
beforeEach(() => stored.clear())
const keyValue = Layer.succeed(KeyValue, {
	get: (key) => stored.get(key) ?? null,
	set: (key, value) => void stored.set(key, value),
	remove: (key) => void stored.delete(key),
})
const ada = UserId.make("00000001-0000-4000-8000-000000000001")
const grace = UserId.make("00000001-0000-4000-8000-000000000002")
const run = <A>(effect: Effect.Effect<A, never, PaletteStorage | KeyValue>, userId: UserId | null = ada) =>
	Effect.runPromise(effect.pipe(Effect.provide(Layer.provideMerge(paletteStorageLayer(userId), keyValue))))
const channel = (n: number) => ChannelId.make(`00000005-0000-4000-8000-${String(n).padStart(12, "0")}`)

describe("the phone's palette recents", () => {
	it("keeps the last eight channels, newest first, each once", async () => {
		const ids = await run(
			Effect.gen(function* () {
				const storage = yield* PaletteStorage
				for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 3]) yield* storage.trackChannel(channel(n))
				return yield* storage.recentChannelIds
			}),
		)
		expect(ids).toEqual([3, 9, 8, 7, 6, 5, 4, 2].map(channel))
	})

	it("reads back a saved search, and nothing after a sign-out", async () => {
		const search = { query: "release", filters: [], timestamp: 1 }
		const seen = await run(
			Effect.gen(function* () {
				const storage = yield* PaletteStorage
				yield* storage.trackChannel(channel(1))
				yield* storage.saveRecentSearches([search])
				const before = yield* storage.recentSearches
				yield* forgetPaletteRecents
				return { before, after: yield* storage.recentSearches, ids: yield* storage.recentChannelIds }
			}),
		)
		expect(seen).toEqual({ before: [search], after: [], ids: [] })
		expect(stored.size).toBe(0)
	})

	it("never shows one user's recents to another, even where no sign-out forgot them", async () => {
		const search = { query: "release", filters: [], timestamp: 1 }
		const recents = Effect.flatMap(PaletteStorage, (storage) =>
			Effect.all([storage.recentChannelIds, storage.recentSearches]),
		)
		const keep = Effect.flatMap(PaletteStorage, (storage) =>
			Effect.andThen(storage.trackChannel(channel(1)), storage.saveRecentSearches([search])),
		)
		await run(keep)
		expect(await run(recents)).toEqual([[channel(1)], [search]])
		expect(await run(recents, grace)).toEqual([[], []])
		expect(await run(recents, null)).toEqual([[], []])
		// What Grace keeps replaces Ada's.
		await run(
			Effect.flatMap(PaletteStorage, (storage) => storage.trackChannel(channel(2))),
			grace,
		)
		expect(await run(recents, grace)).toEqual([[channel(2)], []])
		expect(await run(recents)).toEqual([[], [search]])
	})

	it("reads an unreadable record as empty", async () => {
		stored.set("hazel.recentChannels.v1:https://api.hazel.sh", "{")
		expect(await run(Effect.flatMap(PaletteStorage, (storage) => storage.recentChannelIds))).toEqual([])
	})
})
