import { safeReturnTo } from "@hazel/shared-screens/auth/return-to"
import { Effect } from "effect"
import * as KeyValueStore from "effect/persistence/KeyValueStore"
import { sessionStorageLayer } from "~/lib/platform-storage/web-storage"

export { safeReturnTo }

/**
 * Where to go after sign-in. The OAuth callback may only return to `/` (the API allows exact
 * return routes), so the page the visitor came from is kept in the tab's session store across the
 * provider round trip and taken by the root page once signed in. The value is the bare path, as
 * earlier builds wrote it. A store that refuses (private mode) only means sign-in lands on `/`.
 */

const KEY = "hazel:auth:return-to"

const withStore = <A>(
	use: (store: KeyValueStore.KeyValueStore) => Effect.Effect<A, KeyValueStore.KeyValueStoreError>,
	orElse: A,
): Effect.Effect<A> =>
	KeyValueStore.KeyValueStore.use(use).pipe(
		Effect.provide(sessionStorageLayer),
		Effect.catchTag("KeyValueStoreError", () => Effect.succeed(orElse)),
	)

export const rememberReturnTo = (returnTo: string | null): Effect.Effect<void> =>
	withStore((store) => {
		const safe = safeReturnTo(returnTo)
		return safe === null || safe === "/" ? store.remove(KEY) : store.set(KEY, safe)
	}, undefined)

/** The remembered path, left in place: it applies until a redirect actually goes there (`forgetReturnTo`). */
export const readReturnTo: Effect.Effect<string | null> = withStore(
	(store) => Effect.map(store.get(KEY), (value) => safeReturnTo(value)),
	null,
)

/** Drops the remembered path once the app went there. */
export const forgetReturnTo: Effect.Effect<void> = withStore((store) => store.remove(KEY), undefined)

/** The remembered path, removed as it is read so it applies to one sign-in only. */
export const takeReturnTo: Effect.Effect<string | null> = withStore(
	(store) =>
		store.get(KEY).pipe(
			Effect.tap(() => store.remove(KEY)),
			Effect.map((value) => safeReturnTo(value)),
		),
	null,
)
