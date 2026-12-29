// @vitest-environment happy-dom
import { makeRegistry } from "@mapletechlabs/tessera/web/primitives"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { iconNames } from "../vocabulary/options.ts"
import { svg, webIconsLayer } from "./icons.ts"
import { primitive as button } from "./primitives/controls/button.ts"
import { iconSvgs } from "./icons.generated.ts"

it("draws every supported icon in a named icon-only button and cleans up after scope close", async () => {
	await Effect.gen(function* () {
		const registry = yield* makeRegistry([button])
		const node = registry.create(document, "ts:button")!
		node.set("iconOnly", true)
		for (const name of iconNames) {
			node.set("label", name)
			node.set("icon", name)
			expect(node.outer.getAttribute("aria-label")).toBe(name)
			expect(node.outer.querySelector("svg :is(path, circle, rect)"), name).not.toBeNull()
		}
	}).pipe(Effect.provide(webIconsLayer(iconSvgs)), Effect.scoped, Effect.runPromise)

	// Once the scope closes, icons are no longer leaked globally.
	expect(svg("check")).toBe('<svg viewBox="0 0 18 18" aria-hidden="true"></svg>')
})
