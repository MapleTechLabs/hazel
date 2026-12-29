import { Effect, Exit, Layer } from "effect"
import { expect, it, vi } from "vitest"
import { conformanceGaps, link, obligations, profileFrom } from "./capabilities.ts"
import { NativeHost, nativeHostLayer, nativeHostTestLayer, NativeTransport } from "./host.ts"

it("links every required member, including protected fields on a host without any", async () => {
	for (const key of Object.keys(obligations) as Array<keyof typeof obligations>) {
		const profile = profileFrom(Object.keys(obligations).filter((k) => k !== key))
		const exit = Effect.runSyncExit(link(profile, [key]))
		expect(Exit.isFailure(exit)).toBe(true)
		if (Exit.isFailure(exit)) expect(String(exit.cause)).toContain(key)
	}
	const send = vi.fn()
	const layer = nativeHostLayer().pipe(Layer.provide(NativeTransport.layer(send)))
	await Effect.gen(function* () {
		const n = yield* NativeHost
		const field = n.host.createElement("ts:textField", {})
		n.host.setProp(field, "secret", true)
		n.host.insertBefore(n.container, field, undefined)
		expect(() => n.host.commit?.()).toThrow("textField.secret")
		expect(send).not.toHaveBeenCalled()
		n.host.remove(field)
		const replacement = n.host.createElement("ts:button", {})
		n.host.insertBefore(n.container, replacement, undefined)
		n.host.commit?.()
		expect(send.mock.calls).toHaveLength(1)
		expect(send.mock.calls[0]?.[0]).toMatchObject({ reset: true })
		expect(JSON.stringify(send.mock.calls)).not.toContain("secret")
	}).pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise)

	const installed = profileFrom(["textField.secret"])
	expect(conformanceGaps(["textField.secret"], installed, [])).toEqual([
		{ _tag: "DidNotRun", feature: "textField.secret", scenario: "protectedEntry" },
	])
	expect(
		conformanceGaps(["textField.secret"], installed, [
			{ scenario: "protectedEntry", outcome: "pending" },
		]),
	).toEqual([
		{ _tag: "DidNotPass", feature: "textField.secret", scenario: "protectedEntry", outcome: "pending" },
	])
})

it("refuses duplicate probe credit within one host profile with typed ConformanceGap", () => {
	const installed = profileFrom(["textField.secret"])
	const proof = { scenario: "protectedEntry", outcome: "passed" } as const
	expect(conformanceGaps(["textField.secret"], installed, [proof])).toEqual([])
	expect(conformanceGaps(["textField.secret"], installed, [proof, proof])).toEqual([
		{ _tag: "RanMultipleTimes", feature: "textField.secret", scenario: "protectedEntry", count: 2 },
	])
})

it("requires a slider binding for top-level menu entries only", async () => {
	await Effect.gen(function* () {
		const n = yield* NativeHost
		const menu = n.host.createElement("ts:contextMenu", {})
		const range = { id: "volume", label: "Volume", range: { min: 0, max: 1, value: 0.5 } }
		n.host.insertBefore(n.container, menu, undefined)
		n.host.setProp(menu, "entries", [{ entries: [{ id: "sound", label: "Sound", entries: [range] }] }])
		expect(() => n.host.commit?.()).not.toThrow()
		n.host.setProp(menu, "entries", [{ entries: [range] }])
		expect(() => n.host.commit?.()).toThrow("contextMenu.change")
	}).pipe(
		Effect.provide(nativeHostTestLayer({ profile: profileFrom([]), applyToTree: false })),
		Effect.scoped,
		Effect.runPromise,
	)
})
