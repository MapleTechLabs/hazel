/** The recompute of one channel and the recompute of one person follow the same rules. */
import type { OrganizationId } from "@hazel/schema"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { ChannelAccessSyncService } from "../../services/channel-access-sync"
import { accessKeys, disturbAccess, makeRandomOrg } from "./access-random"
import { onTables, recomputeAll } from "./access-testing"
import { orgTarget } from "./kinds"
import { makeTestObjects } from "./testing"
import { run, uuid } from "./thread-testing"

const EXTRA = { thread: 0.2, other: 0.1 }

describe("the recompute of access", () => {
	it("gives the same rows per channel and per person, on random organizations", { timeout: 60_000 }, () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const met = new Set<string>()
				for (let seed = 1; seed <= 60; seed++) {
					const orgId = uuid() as OrganizationId
					const org = yield* objects.get(orgTarget(orgId))
					const random = makeRandomOrg(org, orgId, seed)
					disturbAccess(org, orgId, random, EXTRA)
					yield* recomputeAll(org)
					const perChannel = accessKeys(org)

					disturbAccess(org, orgId, random, EXTRA)
					yield* onTables(
						org,
						Effect.gen(function* () {
							const access = yield* ChannelAccessSyncService
							for (const user of random.users)
								yield* access.syncUserInOrganization(user.id, orgId)
						}),
					)
					expect(accessKeys(org), `organization ${seed}`).toEqual(perChannel)

					const kindOf = new Map(random.users.map((user) => [user.id as string, user.kind]))
					for (const key of perChannel) {
						const [channel = "", user = ""] = key.split(" ")
						met.add(`${random.kinds.get(channel)}: ${kindOf.get(user)}`)
					}
				}
				// The organizations had these cases in them.
				expect([...met]).toEqual(
					expect.arrayContaining([
						"public: member",
						"private: bot",
						"direct: member",
						"single: member",
						"shared private: member",
						"shared private: former",
						"shared private: guest",
						"shared public: stranger",
					]),
				)
			}),
		),
	)
})
