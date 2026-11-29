/**
 * Email invitations against one in-memory SQLite database: the admin check, the repository's
 * token guards, and a deleted org. The cross-store flow (rows in D1, accept applied at the
 * `OrgObject`) is covered in `worker/objects/directory-path.test.ts`.
 */
import { InvitationRepo } from "@hazel/backend-core"
import * as SqlClient from "effect/sql/SqlClient"
import { CurrentUser } from "@hazel/domain"
import { CurrentRpcScopes } from "@hazel/domain/scopes"
import type { ApiScope } from "@hazel/domain/scopes"
import { OrganizationId, UserId } from "@hazel/schema"
import { ConfigProvider, Effect, Exit, Layer, Option, Schema } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createChatSyncDbHarness, type ChatSyncDbHarness } from "../test/chat-sync-db-harness"
import { type InviteEmail, InviteMailer } from "./invite-mailer"
import { Directory } from "./directory"
import { Invitations } from "./invitations"

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const orgId = Schema.decodeSync(OrganizationId)(id(1))
const owner = Schema.decodeSync(UserId)(id(10))
const member = Schema.decodeSync(UserId)(id(11))
const invitee = Schema.decodeSync(UserId)(id(12))

const users = {
	[owner]: "owner@hazel.test",
	[member]: "member@hazel.test",
	[invitee]: "Invitee@Hazel.test",
} as const

const actor = (userId: UserId) =>
	new CurrentUser.Schema({
		id: userId,
		role: "member",
		avatarUrl: undefined,
		firstName: "Test",
		lastName: "User",
		email: users[userId as keyof typeof users],
		isOnboarded: true,
		timezone: null,
		settings: null,
	})

let harness: ChatSyncDbHarness
const sent: Array<InviteEmail> = []

const CaptureMailer = Layer.succeed(InviteMailer, {
	send: (invite) => Effect.sync(() => void sent.push(invite)),
})

/** Runs as `userId` with the RPC's annotated scope, like a request through the RPC middleware. */
const run = <A, E, R>(
	userId: UserId,
	scope: ApiScope,
	effect: (invitations: typeof Invitations.Service) => Effect.Effect<A, E, R>,
) =>
	harness.run(
		Effect.gen(function* () {
			const invitations = yield* Invitations
			return yield* Effect.exit(effect(invitations))
		}).pipe(
			Effect.provideService(CurrentUser.Context, actor(userId)),
			Effect.provideService(CurrentRpcScopes, [scope]),
			Effect.provide(
				Invitations.layer.pipe(
					// The host's directory, over the same in-memory database.
					Layer.provideMerge(Directory.layerDatabase),
					Layer.provideMerge(CaptureMailer),
					Layer.provideMerge(
						ConfigProvider.layer(
							ConfigProvider.fromUnknown({ FRONTEND_URL: "https://app.hazel.test" }),
						),
					),
				),
			),
		),
	)

const failureTag = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit)
		? exit.cause.reasons.map((reason) =>
				"error" in reason &&
				typeof reason.error === "object" &&
				reason.error !== null &&
				"_tag" in reason.error
					? String(reason.error._tag)
					: reason._tag,
			)
		: []

describe("invitations", () => {
	beforeAll(async () => {
		harness = await createChatSyncDbHarness()
		await harness.reset()
		await harness.run(
			Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				const setupSql = `
						INSERT INTO users (id, "externalId", email, "firstName", "lastName", "userType", "isOnboarded", "createdAt", "updatedAt")
						VALUES
							('${owner}', 'owner', '${users[owner]}', 'Olive', 'Owner', 'user', true, strftime('%Y-%m-%d %H:%M:%f', 'now'), strftime('%Y-%m-%d %H:%M:%f', 'now')),
							('${member}', 'member', '${users[member]}', 'Max', 'Member', 'user', true, strftime('%Y-%m-%d %H:%M:%f', 'now'), strftime('%Y-%m-%d %H:%M:%f', 'now')),
							('${invitee}', 'invitee', '${users[invitee]}', 'Ivy', 'Invitee', 'user', true, strftime('%Y-%m-%d %H:%M:%f', 'now'), strftime('%Y-%m-%d %H:%M:%f', 'now'));
						INSERT INTO organizations (id, name, slug, "isPublic", "createdAt", "updatedAt")
						VALUES ('${orgId}', 'Hazel Labs', 'hazel-labs', false, strftime('%Y-%m-%d %H:%M:%f', 'now'), strftime('%Y-%m-%d %H:%M:%f', 'now'));
						INSERT INTO organization_members (id, "organizationId", "userId", role, "joinedAt", "createdAt")
						VALUES
							('${id(20)}', '${orgId}', '${owner}', 'owner', strftime('%Y-%m-%d %H:%M:%f', 'now'), strftime('%Y-%m-%d %H:%M:%f', 'now')),
							('${id(21)}', '${orgId}', '${member}', 'member', strftime('%Y-%m-%d %H:%M:%f', 'now'), strftime('%Y-%m-%d %H:%M:%f', 'now'));
					`
				yield* Effect.forEach(
					setupSql.split(";").filter((statement) => statement.trim() !== ""),
					(statement) => sql.unsafe(statement),
				)
			}),
		)
	}, 120_000)

	afterAll(async () => {
		await harness?.stop()
	})

	it("only admins and owners invite", async () => {
		const exit = await run(member, "organization-members:write", (invitations) =>
			invitations.create({ organizationId: orgId, emails: ["new@hazel.test"], role: "member" }),
		)
		expect(failureTag(exit)).toEqual(["UnauthorizedError"])
	})

	it("a stale send failure or acceptance cannot consume a replacement invitation", async () => {
		const result = await harness.run(
			Effect.gen(function* () {
				const repo = yield* InvitationRepo
				const data = {
					organizationId: orgId,
					email: "race@hazel.test",
					role: "member" as const,
					invitedBy: owner,
					expiresAt: new Date(Date.now() + 60000),
				}
				const first = yield* repo.upsertPending({ ...data, tokenHash: "first-token" })
				const replacement = yield* repo.upsertPending({ ...data, tokenHash: "replacement-token" })
				const revoked = yield* repo.revoke(first.id, first.tokenHash)
				const accepted = yield* repo.claimAcceptance(first.id, invitee, first.tokenHash, new Date())
				const pending = yield* repo.findById(replacement.id)
				return { revoked, accepted, pending }
			}).pipe(Effect.provide(InvitationRepo.layer)),
		)
		expect(Option.isNone(result.revoked)).toBe(true)
		expect(Option.isNone(result.accepted)).toBe(true)
		expect(Option.getOrNull(result.pending)?.status).toBe("pending")
	})

	it("revoking an invitation that is being accepted is refused, not silently ignored", async () => {
		const claimed = await harness.run(
			Effect.gen(function* () {
				const repo = yield* InvitationRepo
				const invite = yield* repo.upsertPending({
					organizationId: orgId,
					email: "midaccept@hazel.test",
					role: "member",
					tokenHash: "midaccept-token",
					invitedBy: owner,
					expiresAt: new Date(Date.now() + 60000),
				})
				yield* repo.claimAcceptance(invite.id, invitee, invite.tokenHash, new Date())
				return invite
			}).pipe(Effect.provide(InvitationRepo.layer)),
		)
		const exit = await run(owner, "organization-members:write", (invitations) =>
			invitations.revoke({ id: claimed.id }),
		)
		expect(failureTag(exit)).toEqual(["InvitationUnavailableError"])
	})

	it("a failed join's claim is superseded, not stuck, when the address was re-invited meanwhile", async () => {
		const result = await harness.run(
			Effect.gen(function* () {
				const repo = yield* InvitationRepo
				const data = {
					organizationId: orgId,
					email: "reinvite@hazel.test",
					role: "member" as const,
					invitedBy: owner,
					expiresAt: new Date(Date.now() + 60000),
				}
				const first = yield* repo.upsertPending({ ...data, tokenHash: "reinvite-first" })
				yield* repo.claimAcceptance(first.id, invitee, first.tokenHash, new Date())
				// `accepting` is outside the pending-email index: the re-invite inserts a second row.
				const second = yield* repo.upsertPending({ ...data, tokenHash: "reinvite-second" })
				const released = yield* repo.releaseAcceptance(first.id, invitee)
				return {
					released,
					first: yield* repo.findById(first.id),
					second: yield* repo.findById(second.id),
				}
			}).pipe(Effect.provide(InvitationRepo.layer)),
		)
		expect(Option.getOrNull(result.released)).toBe("superseded")
		expect(Option.getOrNull(result.first)?.status).toBe("revoked")
		expect(Option.getOrNull(result.second)?.status).toBe("pending")
	})

	it("inviting into a deleted organization fails with OrganizationNotFoundError, not a 500", async () => {
		const deletedOrgId = Schema.decodeSync(OrganizationId)(id(2))
		await harness.run(
			Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql.unsafe(
					`INSERT INTO organizations (id, name, slug, "isPublic", "createdAt", "updatedAt", "deletedAt")
						VALUES ('${deletedOrgId}', 'Gone Labs', 'gone-labs', false, strftime('%Y-%m-%d %H:%M:%f', 'now'), strftime('%Y-%m-%d %H:%M:%f', 'now'), strftime('%Y-%m-%d %H:%M:%f', 'now'))`,
				)
				yield* sql.unsafe(
					`INSERT INTO organization_members (id, "organizationId", "userId", role, "joinedAt", "createdAt")
						VALUES ('${id(22)}', '${deletedOrgId}', '${owner}', 'owner', strftime('%Y-%m-%d %H:%M:%f', 'now'), strftime('%Y-%m-%d %H:%M:%f', 'now'))`,
				)
			}),
		)

		const exit = await run(owner, "organization-members:write", (invitations) =>
			invitations.create({ organizationId: deletedOrgId, emails: ["late@hazel.test"], role: "member" }),
		)
		expect(failureTag(exit)).toEqual(["OrganizationNotFoundError"])
	})
})
