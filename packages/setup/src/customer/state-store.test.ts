import { STATE_STORE_VERSION } from "@alchemy.run/cloudflare/StateStore/Api"
import { describe, expect, test } from "vitest"
import { alchemyVersionOf, recordedStoreVersion, storeSupport, storeVersionOf } from "./state-store.ts"
import rootPackage from "../../../../package.json"

describe("the state store a release can use", () => {
	test("knows the store version of the Alchemy this checkout deploys with", () => {
		const alchemy = alchemyVersionOf(JSON.stringify(rootPackage)) ?? ""
		expect(storeVersionOf(alchemy)).toBe(STATE_STORE_VERSION)
	})

	test("an Alchemy from before the store's version is too old for it", () => {
		expect(storeSupport(9, "2.0.0-beta.87")).toEqual({ _tag: "TooOld", needs: "2.0.0-beta.88" })
		expect(storeSupport(9, "2.0.0-beta.88")).toEqual({ _tag: "Supported" })
		expect(storeSupport(9, "2.0.0-beta.100")).toEqual({ _tag: "Supported" })
		expect(storeSupport(9, "2.0.0")).toEqual({ _tag: "Supported" })
		expect(storeSupport(8, "2.0.0-beta.87")).toEqual({ _tag: "Supported" })
		expect(storeSupport(7, "2.0.0-beta.87")).toEqual({ _tag: "Supported" })
	})

	test("a store newer than this installer knows refuses only the Alchemy versions it knows", () => {
		expect(storeSupport(99, "2.0.0-beta.88")).toEqual({ _tag: "TooOld", needs: undefined })
		expect(storeSupport(99, "3.0.0")).toEqual({ _tag: "Unknown" })
	})

	test("says so when either version cannot be read", () => {
		expect(storeSupport(undefined, "2.0.0-beta.88")).toEqual({ _tag: "Unknown" })
		expect(storeSupport(9, undefined)).toEqual({ _tag: "Unknown" })
		expect(alchemyVersionOf("not json")).toBeUndefined()
		expect(alchemyVersionOf("{}")).toBeUndefined()
		expect(recordedStoreVersion(undefined)).toBeUndefined()
		expect(recordedStoreVersion({ bindings: [{ name: "OTHER", text: "9" }] })).toBeUndefined()
		expect(recordedStoreVersion({ bindings: [{ name: "ALCHEMY_STATE_STORE_VERSION", text: "9" }] })).toBe(
			9,
		)
	})
})
