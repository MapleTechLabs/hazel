import { ACCOUNTS_BY_KEY } from "../../../web-foldkit/src/test/fixtures/customers"
import { customersRpcs, seedCustomers } from "../customers-seed"
import type { PageFixture } from "../page-fixture"
import { adaUserId } from "../snapshot"

/**
 * `/hazel/customers/settings/unmatched`: Stripe customers with a strong, a weak and no suggestion,
 * Clerk users, Maple groups by events, one ignored record and an ignore rule (PK10).
 */

const NOW = Date.parse("2026-11-26T15:00:00Z")
const HOUR = 3_600_000
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()
const id = (prefix: string, n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`

interface Seed {
	readonly n: number
	readonly provider: "stripe" | "clerk" | "maple"
	readonly entityType: "account" | "contact"
	readonly externalId: string
	readonly label: string
	readonly email?: string
	readonly domain?: string
	readonly valueMinor?: number
	readonly events?: number
	readonly suggested?: keyof typeof ACCOUNTS_BY_KEY
	readonly confidence?: number | null
	readonly reason: string
	readonly status?: "open" | "ignored"
}

const SEEDS: ReadonlyArray<Seed> = [
	{
		n: 1,
		provider: "stripe",
		entityType: "account",
		externalId: "cus_Q8x2LmA",
		label: "Acme Inc.",
		email: "billing@acme.dev",
		domain: "acme.dev",
		valueMinor: 129_900,
		suggested: "acme",
		confidence: 0.92,
		reason: "The billing email's domain matches Acme Robotics",
	},
	{
		n: 2,
		provider: "stripe",
		entityType: "account",
		externalId: "cus_R1kz8Pn",
		label: "Kestrel GmbH",
		email: "finance@kestrel.de",
		domain: "kestrel.de",
		valueMinor: 49_000,
		suggested: "kestrel",
		confidence: 0.5,
		reason: "Two accounts share the name Kestrel",
	},
	{
		n: 3,
		provider: "stripe",
		entityType: "account",
		externalId: "staging-lumen",
		label: "Lumen (staging)",
		domain: "staging.lumen.io",
		valueMinor: 0,
		reason: "No account has this domain or name",
	},
	{
		n: 4,
		provider: "clerk",
		entityType: "contact",
		externalId: "user_2b9QxL",
		label: "Priya Raman",
		email: "priya@northwind.dev",
		domain: "northwind.dev",
		suggested: "northwind",
		confidence: null,
		reason: "Active in Northwind Labs",
	},
	{
		n: 5,
		provider: "maple",
		entityType: "account",
		externalId: "org-halcyon-eu",
		label: "halcyon-eu",
		events: 6_951,
		reason: "No account has this group id",
	},
	{
		n: 6,
		provider: "stripe",
		entityType: "account",
		externalId: "cus_Test01",
		label: "Test customer",
		email: "test@example.com",
		domain: "example.com",
		valueMinor: 0,
		reason: "No account has this domain or name",
		status: "ignored",
	},
]

const record = (seed: Seed) => ({
	id: id("0000c0a1", seed.n),
	connectionId: id("0000000c", 1),
	provider: seed.provider,
	entityType: seed.entityType,
	externalId: seed.externalId,
	label: seed.label,
	email: seed.email ?? null,
	domain: seed.domain ?? null,
	valueMinor: seed.valueMinor ?? null,
	currency: seed.valueMinor === undefined ? null : "USD",
	eventCount30d: seed.events ?? null,
	payload: {},
	suggestedAccountId: seed.suggested === undefined ? null : ACCOUNTS_BY_KEY[seed.suggested].id,
	confidence: seed.confidence ?? null,
	reason: seed.reason,
	status: seed.status ?? "open",
	resolvedByUserId: null,
	resolvedAt: null,
	createdAt: at(-seed.n * HOUR),
	updatedAt: at(-seed.n * HOUR),
})

const list = (payload: Record<string, unknown>) => {
	const items = SEEDS.filter((seed) => (seed.status ?? "open") === payload.status).map(record)
	return { items, nextCursor: null, openCount: SEEDS.filter((seed) => seed.status === undefined).length }
}

const fixture: PageFixture = {
	seed: seedCustomers,
	rpcs: {
		...customersRpcs,
		"customers.unmatched.list": list,
		"customers.ignoreRules.list": () => ({
			items: [
				{
					id: id("0000c0a2", 1),
					provider: "stripe",
					entityType: "account",
					field: "domain",
					pattern: "example.com",
					createdBy: adaUserId,
					createdAt: at(-48 * HOUR),
				},
			],
		}),
	},
}

export default fixture
