/**
 * `org.acceptInvitation` in an organization with more channels than one statement can bind
 * (Durable Object SQLite: 100 parameters): the join and its `channel_access` rows still land.
 */
import type { OrganizationId, UserId } from "@hazel/schema"
import { Effect, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { orgTarget } from "../kinds"
import { makeTestObjects } from "../testing"
import { uuid } from "../customers/test-kit"

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

describe("org.acceptInvitation", () => {
	it("joins an organization with 150 public channels (past the 100 bound-parameter limit)", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const orgId = uuid() as OrganizationId
				const owner = uuid() as UserId
				const invitee = uuid() as UserId
				const org = yield* objects.get(orgTarget(orgId))
				const db = org.storage.db
				db.prepare(`INSERT INTO organizations (id, name) VALUES (?, 'Acme')`).run(orgId)
				db.prepare(
					`INSERT INTO organization_members (id, organizationId, userId, role) VALUES (?, ?, ?, 'owner')`,
				).run(uuid(), orgId, owner)
				const insertChannel = db.prepare(
					`INSERT INTO channels (id, name, type, organizationId) VALUES (?, ?, 'public', ?)`,
				)
				for (let i = 0; i < 150; i++) insertChannel.run(uuid(), i === 0 ? "general" : `c${i}`, orgId)

				const now = new Date().toISOString()
				const result = yield* org.applyEffect({
					objectId: orgId,
					kind: "org.acceptInvitation",
					payload: {
						invitationId: uuid(),
						organizationId: orgId,
						role: "member",
						invitedBy: owner,
						user: {
							id: invitee,
							externalId: `ext-${invitee}`,
							email: "invitee@example.com",
							firstName: "In",
							lastName: "Vitee",
							avatarUrl: null,
							userType: "user",
							settings: null,
							isOnboarded: true,
							timezone: null,
							createdAt: now,
							updatedAt: now,
							deletedAt: null,
						},
					},
					key: uuid(),
					sender: { kind: "worker" },
				})
				expect(result._tag).toBe("Applied")
				expect(
					db.prepare(`SELECT count(*) AS n FROM channel_access WHERE userId = ?`).all(invitee),
				).toEqual([{ n: 150 }])
			}),
		))
})
