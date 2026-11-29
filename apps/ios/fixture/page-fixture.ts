/**
 * Per-page fixture data: `./pages/<id>.ts` default-exports a `PageFixture`, the file name the page's
 * id in `apps/web-foldkit/src/parity/pages/`. The fixture API applies a page's data on request
 * (`scripts/fixture-backend.ts --page <id>`), so a screen that needs it shows on the simulator.
 */
import type { FixtureServer } from "./fixture-socket"
import type { Responder } from "./offline-backend"

export interface PageFixture {
	/** Rows written before the app starts, as `server.write(kind, sourceId, table, rows)`. */
	readonly seed?: (server: FixtureServer) => void
	/** RPC answers by tag (encoded success values), over the fixture's own. */
	readonly rpcs?: Readonly<Record<string, Responder>>
	/** The link-preview worker's JSON for a request (`/link-preview`, `/tweet`), over the network's. */
	readonly unfurls?: (url: URL) => object | undefined
	/** A live reply socket's frames by message id (`fixture-socket.ts` `live`). */
	readonly live?: (messageId: string) => ReadonlyArray<object> | undefined
	/** HTTP API answers by path (`makeOfflineFetch`'s `http`). */
	readonly http?: Readonly<Record<string, () => object>>
}
