/**
 * The page's own Web Storage as a `KeyValueStore`: `localStorageLayer` (kept on disk, also in the
 * desktop app) and `sessionStorageLayer` (this tab, until it closes). Where the store is missing or
 * reading it throws (blocked storage, a partitioned frame), the layer is an empty in-memory store, so
 * nothing persists and nothing fails.
 *
 * Settings that follow the user across the desktop app's stores use `platform-key-value-store.ts`.
 */
import { Effect, Layer } from "effect"
import * as KeyValueStore from "effect/persistence/KeyValueStore"

type StorageName = "localStorage" | "sessionStorage"

const webStorage = (name: StorageName): Layer.Layer<KeyValueStore.KeyValueStore> =>
	Layer.unwrap(
		Effect.try(() => (globalThis as Partial<Record<StorageName, Storage>>)[name]).pipe(
			Effect.map((storage) =>
				storage === undefined ? KeyValueStore.layerMemory : KeyValueStore.layerStorage(() => storage),
			),
			Effect.orElseSucceed(() => KeyValueStore.layerMemory),
		),
	)

export const localStorageLayer = webStorage("localStorage")
export const sessionStorageLayer = webStorage("sessionStorage")
