import { describe, expect, it } from "vitest"
import { isTagKey } from "../../vocabulary/spec.ts"
import { targetKey, targetOf } from "../index.ts"
import { hazelAppSystem } from "../system.ts"
import { recipes } from "./index.ts"

describe("style recipes", () => {
	it("imports a unique recipe for each styled vocabulary tag", () => {
		const keys = recipes.map((recipe) => targetOf(recipe).name)
		expect(new Set(keys).size).toBe(keys.length)
		expect(keys).toEqual(expect.arrayContaining(["text", "stack", "button", "message"]))
		for (const key of keys) expect(isTagKey(key), key).toBe(true)
	})

	it("builds hazelAppSystem with unique targets for primitives, extensions, roles, and surfaces", () => {
		const targetKeys = hazelAppSystem.recipes.map((recipe) => targetKey(targetOf(recipe)))
		expect(new Set(targetKeys).size).toBe(targetKeys.length)
		expect(targetKeys).toEqual(
			expect.arrayContaining([
				"primitive:callTile",
				"primitive:composer",
				"primitive:message",
				"extension:BrandPanel",
				"extension:GifPicker",
				"extension:CallVideo",
				"extension:ShortcutRecorder",
				"extension:HtmlRender",
				"role:gifRetry",
				"role:shortcutCap",
			]),
		)
		expect(hazelAppSystem.surfaces?.map((s) => s.name)).toContain("media")
	})
})
