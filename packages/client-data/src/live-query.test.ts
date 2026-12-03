import { CollectionImpl, createCollection, localOnlyCollectionOptions } from "@tanstack/db"
import { Effect, Stream } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { liveQueryStream } from "./live-query"

interface Item {
	readonly id: string
}

afterEach(() => vi.restoreAllMocks())

describe("liveQueryStream", () => {
	it("hands the mapper a time taken before the rows were read", async () => {
		const items = createCollection(
			localOnlyCollectionOptions<Item>({ getKey: (item) => item.id, initialData: [{ id: "a" }] }),
		)
		// Each clock read and each read of a collection's rows, in order. The clock jumps five
		// seconds a read, as if the app were suspended between any two steps.
		const events: Array<string> = []
		let clock = 0
		vi.spyOn(Date, "now").mockImplementation(() => {
			clock += 5_000
			events.push(`now ${clock}`)
			return clock
		})
		const toArray = Object.getOwnPropertyDescriptor(CollectionImpl.prototype, "toArray")!.get!
		vi.spyOn(CollectionImpl.prototype, "toArray", "get").mockImplementation(function (
			this: CollectionImpl,
		) {
			events.push("rows")
			return toArray.call(this)
		})
		const [first] = await Effect.runPromise(
			liveQueryStream<Item, { readonly ids: ReadonlyArray<string>; readonly readAt: number }>(
				(q) => q.from({ item: items }),
				(rows, readAt) => ({ ids: rows.map((row) => row.id), readAt }),
			).pipe(Stream.take(1), Stream.runCollect),
		)
		expect(first?.ids).toEqual(["a"])
		// The rows the mapper got were read after the clock read it was handed: anything written
		// after `readAt` may be missing from them, nothing written before it is.
		const lastRows = events.lastIndexOf("rows")
		const handed = events.indexOf(`now ${first?.readAt}`)
		expect(handed).toBeGreaterThanOrEqual(0)
		expect(handed).toBeLessThan(lastRows)
	})
})
