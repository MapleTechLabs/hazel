import { Renderer } from "@effect/ui"
import { NativeHost, nativeHostLayer, NativeTransport } from "@hazel/ui/native/host"
import { Tree } from "@hazel/ui/native/tree"
import { Tessera } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Result, Schema } from "effect"
import { expect, it } from "vitest"
import { ListRef, ScrollToRow } from "@hazel/shared-screens/chat/live"
import { MessageListMessage as M } from "@hazel/shared-screens/chat/messages"

// Reproduce the paging boundary with the real list ref, command layer and native renderer.
// The simulator checks measured positioning separately.
const Paging = Tessera.component({
	name: "Paging",
	props: Schema.Struct({}),
	model: Schema.Struct({ loaded: Schema.Boolean, status: Schema.String }),
	message: M,
}).make({
	init: () => ({ loaded: false, status: "waiting" }),
	update: ($, m) => {
		if (m._tag === "PressedJumpToUnread")
			return $.evolve({ loaded: () => true }).run(
				ScrollToRow.make({ key: "target", center: true, attempt: 7 }),
			)
		if (m._tag === "ScrollFinished" && m.attempt === 7 && m.key === "target")
			return $.evolve({ status: () => (m.applied ? "landed" : "missed") })
		return $
	},
	view: (h, model) =>
		h.list
			.ref(ListRef)
			.children(
				h.listDivider.key("status").label(model.status),
				...(model.loaded ? [h.listDivider.key("target").label("Page two")] : []),
			),
})

it.each([true, false])(
	"commits a paged-in target before scrolling and settles a %s reply",
	async (success) => {
		const tree = new Tree()
		const observed: Array<{ mounted: boolean; args: unknown }> = []
		let nativeRef: NativeHost["Service"] | undefined
		const hostLayer = nativeHostLayer().pipe(
			Layer.provide(
				NativeTransport.layer((batch) => {
					Result.getOrThrow(tree.applyResult(batch))
					for (const op of batch.ops) {
						if (op[0] !== "command" || op[3] !== "scrollTo") continue
						observed.push({
							mounted: tree.outline(op[2]).some((line) => line.includes('key="target"')),
							args: op[4],
						})
						queueMicrotask(() => {
							if (nativeRef === undefined) return
							Effect.runSync(
								nativeRef.receive(
									JSON.stringify([
										"reply",
										op[1],
										success,
										success
											? { key: "target", placement: "exact", delta: 0 }
											: "missing row",
									]),
								),
							)
						})
					}
				}),
			),
		)
		const layer = ScrollToRow.layer.pipe(Layer.provideMerge(hostLayer))
		await Effect.gen(function* () {
			const native = yield* NativeHost
			nativeRef = native
			const root = yield* Renderer.mount(Paging, {}, native.container)
			yield* Effect.promise(async () => {
				await expect.poll(() => tree.outline().join(" ")).toContain("waiting")
			})
			expect(tree.outline().join(" ")).not.toContain("Page two")
			root.send(M.PressedJumpToUnread())
			yield* Effect.promise(async () => {
				await expect.poll(() => tree.outline().join(" ")).toContain(success ? "landed" : "missed")
			})
			expect(observed).toEqual([{ mounted: true, args: { key: "target", center: true } }])
			expect(yield* native.pendingCommands).toBe(0)
		}).pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise)
	},
)
