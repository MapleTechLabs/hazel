import { EMPTY_SYNC_STATS } from "@hazel/domain/customers"
import type { PageFixture } from "../page-fixture"
import { orgId } from "../snapshot"
import sources from "./customers-sources"

/**
 * `/hazel/customers/settings/sources/clerk`: the Data sources fixture's connected Clerk, with a week
 * of runs (scheduled, manual, one failed) for its history (PK9b).
 */

const NOW = Date.parse("2026-11-26T15:00:00Z")
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()
const id = (prefix: string, n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`

const run = (
	n: number,
	trigger: "scheduled" | "manual" | "webhook",
	agoMs: number,
	fields: Readonly<Record<string, unknown>> = {},
) => ({
	id: id("0000000d", 10 + n),
	organizationId: orgId,
	connectionId: id("0000000c", 1),
	provider: "clerk",
	trigger,
	status: "succeeded",
	startedAt: at(-agoMs),
	finishedAt: at(-agoMs + 42_000),
	progress: null,
	stats: { ...EMPTY_SYNC_STATS, accounts: 3, contacts: 41 },
	error: null,
	cursor: null,
	...fields,
})

const runs = [
	run(1, "scheduled", 12 * MINUTE),
	run(2, "manual", 2 * HOUR, { stats: { ...EMPTY_SYNC_STATS, contacts: 7 } }),
	run(3, "scheduled", 13 * HOUR, {
		status: "failed",
		error: { code: "rate_limited", message: "429", httpStatus: 429 },
		stats: EMPTY_SYNC_STATS,
	}),
	run(4, "scheduled", 26 * HOUR),
]

const fixture: PageFixture = {
	...sources,
	seed: (server) => {
		sources.seed?.(server)
		server.write("customers", orgId, "customer_sync_runs", runs)
	},
}

export default fixture
