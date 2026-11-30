/**
 * Durable Object SQLite refuses a statement that binds more than 100 parameters, so a write over
 * a list that grows with the org (channels, viewers, bots, commands) is batched
 * (`lib/sql-limits.ts`). Each case here would have failed with "too many SQL variables".
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite"
import type { BotId, ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Effect, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { uuid } from "./customers/test-kit"
import { channelTarget, orgTarget } from "./kinds"
import { makeTestObjects } from "./testing"

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

const count = (db: DatabaseSync, sql: string, ...args: Array<SQLInputValue>) => db.prepare(sql).all(...args)

describe("statements stay under the 100-parameter limit", () => {
	it("org.acceptInvitation joins an organization with 150 public channels", () =>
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
					count(db, `SELECT count(*) AS n FROM channel_access WHERE userId = ?`, invitee),
				).toEqual([{ n: 150 }])
			}),
		))

	it("channel.setViewers takes 150 viewers and 40 bots, then drops all but one", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const orgId = uuid() as OrganizationId
				const channelId = uuid() as ChannelId
				const channel = yield* objects.get(channelTarget(channelId))
				const viewers = Array.from({ length: 150 }, () => ({
					userId: uuid() as UserId,
					organizationId: orgId,
					role: "member" as const,
				}))
				const bots = Array.from({ length: 40 }, () => ({
					botId: uuid() as BotId,
					botUserId: uuid() as UserId,
					region: null,
				}))
				const setViewers = (
					version: number,
					payload: { viewers: typeof viewers; bots: typeof bots },
				) =>
					channel.applyEffect({
						objectId: channelId,
						kind: "channel.setViewers",
						payload: { organizationId: orgId, conversationId: null, version, ...payload },
						key: uuid(),
						sender: { kind: "org", id: orgId },
					})
				const db = channel.storage.db
				expect((yield* setViewers(1, { viewers, bots }))._tag).toBe("Applied")
				expect(count(db, `SELECT count(*) AS n FROM channel_viewers`)).toEqual([{ n: 150 }])
				expect(count(db, `SELECT count(*) AS n FROM channel_bots`)).toEqual([{ n: 40 }])

				expect((yield* setViewers(2, { viewers: viewers.slice(0, 1), bots: [] }))._tag).toBe(
					"Applied",
				)
				expect(count(db, `SELECT count(*) AS n FROM channel_viewers`)).toEqual([{ n: 1 }])
				expect(count(db, `SELECT count(*) AS n FROM channel_bots`)).toEqual([{ n: 0 }])
			}),
		))

	it("org.upsertBotProjection copies a bot with 30 commands", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjects
				const orgId = uuid() as OrganizationId
				const org = yield* objects.get(orgTarget(orgId))
				const botId = uuid() as BotId
				const now = new Date().toISOString()
				const result = yield* org.applyEffect({
					objectId: orgId,
					kind: "org.upsertBotProjection",
					payload: {
						bot: {
							id: botId,
							userId: uuid() as UserId,
							createdBy: uuid() as UserId,
							name: "Busy bot",
							description: null,
							webhookUrl: null,
							apiTokenHash: "hash",
							scopes: null,
							metadata: null,
							isPublic: false,
							installCount: 0,
							mentionable: true,
							allowedIntegrations: null,
							createdAt: now,
							updatedAt: now,
							deletedAt: null,
						},
						commands: Array.from({ length: 30 }, (_, i) => ({
							id: uuid(),
							botId,
							name: `command-${i}`,
							description: "Does a thing",
							arguments: null,
							usageExample: null,
							isEnabled: true,
							createdAt: now,
							updatedAt: now,
						})),
					},
					key: uuid(),
					sender: { kind: "worker" },
				})
				expect(result._tag).toBe("Applied")
				expect(
					count(org.storage.db, `SELECT count(*) AS n FROM bot_commands WHERE botId = ?`, botId),
				).toEqual([{ n: 30 }])
			}),
		))
})
