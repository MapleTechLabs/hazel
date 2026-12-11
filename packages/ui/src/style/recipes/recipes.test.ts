import { expect, it } from "vitest"
import { isTagKey } from "../../vocabulary/spec.ts"
import { recipes } from "./index.ts"

it("imports a unique recipe for each styled vocabulary tag", () => {
	const keys = recipes.map((recipe) => recipe.primitive)
	expect(new Set(keys).size).toBe(keys.length)
	expect(keys).toEqual(expect.arrayContaining(["text", "stack", "button", "message"]))
	for (const key of keys) expect(isTagKey(key), key).toBe(true)
})
