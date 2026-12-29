/**
 * Mounts the bench list on the native host and collects its batches, the same way in node (vitest) and
 * in JavaScriptCore (`entry.ts`), so op counts and bytes agree across both.
 */
import { Renderer } from "@effect/ui"
import { Effect, Layer, Schema } from "effect"
import { NativeHost, nativeHostLayer, NativeTransport } from "../native/host.ts"
import type { Batch, Json } from "@mapletechlabs/tessera/native/wire"
import { type ListProps, MessageList, ListMessage } from "./MessageList.ts"

export interface Taken {
	readonly batches: ReadonlyArray<Batch>
	readonly ops: number
	/** The batches as Swift receives them, one JSON per line. */
	readonly json: string
}

export interface Bench {
	readonly start: () => void
	/** An event on the list node, as Swift would fire it. */
	readonly fire: (event: string, payload?: Json) => boolean
	readonly take: () => Taken
	readonly nodeCount: () => number
	/** Live ids of the list's children, oldest first. */
	readonly listChildren: () => ReadonlyArray<number>
	readonly listId: () => number | undefined
}

export const defaults = (option: ListProps["option"], initial = 3000): ListProps => ({
	option,
	total: 3000,
	initial,
	page: 100,
	pad: 40,
})

export const makeBench = (props: ListProps): Bench => {
	let pending: Array<Batch> = []
	// Benchmark-only messages are direct model input. Keep the native vocabulary closed.
	let send: ((message: typeof ListMessage.Type) => void) | undefined
	let native: NativeHost["Service"] | undefined
	const command = Schema.Union([
		Schema.Struct({ kind: Schema.Literals(["older", "new"]) }),
		Schema.Struct({ kind: Schema.Literal("react"), id: Schema.String }),
	])
	const viewport = Schema.Struct({ first: Schema.Finite, last: Schema.Finite })
	const hostLayer = nativeHostLayer().pipe(
		Layer.provide(
			NativeTransport.layer((batch) => {
				pending.push(batch)
			}),
		),
	)
	const listId = () => {
		if (native === undefined) return undefined
		for (const node of native.nodes.values()) if (node.tag === "ts:list") return node.id
		return undefined
	}
	return {
		start: () => {
			Effect.gen(function* () {
				native = yield* NativeHost
				const root = yield* Renderer.mount(MessageList, props, native.container)
				send = (message) => root.send(message)
				return yield* Effect.never
			}).pipe(Effect.provide(hostLayer), Effect.scoped, Effect.runFork)
		},
		fire: (event, payload = {}) => {
			if (send && event === "bench" && Schema.is(command)(payload)) {
				send(ListMessage.Bench({ command: payload }))
				return true
			}
			if (send && event === "viewport" && Schema.is(viewport)(payload)) {
				send(ListMessage.Viewport(payload))
				return true
			}
			const id = listId()
			return id === undefined || native === undefined
				? false
				: Effect.runSync(native.fire(id, event, payload))
		},
		take: () => {
			const batches = pending
			pending = []
			let ops = 0
			for (const batch of batches) ops += batch.ops.length
			return { batches, ops, json: batches.map((batch) => JSON.stringify(batch)).join("\n") }
		},
		nodeCount: () => native?.nodes.size ?? 0,
		listChildren: () => {
			const id = listId()
			const list = id === undefined || native === undefined ? undefined : native.nodes.get(id)
			return list === undefined ? [] : list.children.map((child) => child.id)
		},
		listId,
	}
}
