import { describe, expect, it } from "vitest"
import { isTagKey } from "../../vocabulary/spec.ts"
import { targetKey, targetOf } from "../index.ts"
import { hazelAppSystem, hazelSheets } from "../system.ts"
import { recipes } from "./index.ts"

describe("style recipes", () => {
	it("links every app target and uses shared tracks for composer, list and typing motion", () => {
		const { graph, tracks, sheet } = hazelSheets
		expect(graph.rootRecipes.size).toBe(hazelAppSystem.recipes.length)
		for (const recipe of graph.rootRecipes.values()) {
			const linked = sheet(recipe)
			expect(linked.target).toEqual(targetOf(recipe))
			expect([...linked.byPart.values()].flat()).toHaveLength(linked.layers.length)
		}
		const uses = (tag: string) => sheet(graph.rootRecipes.get("primitive:" + tag)!).bindings
		expect(uses("composer").find((b) => b.use.part === "suggestions")?.track).toBe(
			tracks.get("suggestionsIn"),
		)
		expect(uses("list").find((b) => b.use.part === "spinner")?.use.stagger).toBe(0.2)
		expect(uses("typingIndicator").find((b) => b.use.part === "dot")?.use.staggerAhead).toBe(true)
	})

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
