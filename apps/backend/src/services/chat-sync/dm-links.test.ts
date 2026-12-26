/** Linking a direct message to a provider's channel: who makes the link, and that it copies. */
import { CreateDmChannelRequest } from "@hazel/domain/rpc"
import type {
	ChannelId,
	ExternalChannelId,
	ExternalMessageId,
	ExternalUserId,
	SyncChannelLinkId,
	UserId,
} from "@hazel/schema"
import { Cause, Effect, Exit, Option } from "effect"
import { describe, expect, it } from "vitest"
import { channelTarget } from "../../worker/objects/kinds"
import { makeTestObjects } from "../../worker/objects/testing"
import type { HazelRpcTag } from "../../rpc/dispatch"
import type { ChatSyncProviderId } from "./provider"
import { callRpc, makeChatSyncOrg, ok, rows, runScoped } from "./testing-world"

const EXTERNAL = "222222222222222222" as ExternalChannelId

const refusal = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined

/** An organization connected to `provider`, and a direct message of its owner and `friend`. */
const makeDmWorld = (provider: ChatSyncProviderId, type: "single" | "direct") =>
	Effect.gen(function* () {
		const objects = yield* makeTestObjects
		const workspaceId = "111111111111111111"
		const world = yield* makeChatSyncOrg(objects, { provider, workspaceId, installedIn: workspaceId })
		const { org, orgId, owner } = world
		const [friend, admin] = [crypto.randomUUID(), crypto.randomUUID()] as [UserId, UserId]
		for (const id of [friend, admin]) {
			org.storage.db
				.prepare(
					`INSERT INTO users (id, externalId, email, firstName, lastName) VALUES (?, ?, ?, 'First', 'Last')`,
				)
				.run(id, `ext-${id}`, `${id}@example.com`)
			org.storage.db
				.prepare(
					`INSERT INTO organization_members (organizationId, userId, role) VALUES (?, ?, 'admin')`,
				)
				.run(orgId, id)
		}
		const as = (user: UserId, tag: HazelRpcTag, payload: Readonly<Record<string, unknown>>) =>
			callRpc(org, orgId, tag, { organizationId: orgId, ...payload }, user)
		const created = (yield* ok(
			yield* callRpc(
				org,
				orgId,
				"channel.createDm",
				new CreateDmChannelRequest({ participantIds: [friend], type, organizationId: orgId }),
				owner,
			),
		)) as { data: { id: ChannelId } }
		const dmId = created.data.id
		const dm = yield* objects.get(channelTarget(dmId))
		const link = (user: UserId, hazelChannelId = dmId) =>
			as(user, "chatSync.channelLink.create", {
				syncConnectionId: world.syncConnectionId,
				hazelChannelId,
				externalChannelId: EXTERNAL,
			})
		const links = () =>
			rows<{ id: SyncChannelLinkId; hazelChannelId: ChannelId; isActive: number }>(
				org,
				`SELECT id, hazelChannelId, isActive FROM chat_sync_channel_links WHERE deletedAt IS NULL`,
			)
		let sent = 0
		/** One message each way: how often each arrived. */
		const copies = Effect.gen(function* () {
			const nth = ++sent
			yield* world.inbound({
				provider,
				externalWorkspaceIds: [workspaceId],
				externalChannelId: EXTERNAL,
				dedupeKey: `create:${nth}`,
				author: {
					externalUserId: "333333333333333333" as ExternalUserId,
					displayName: "Dana",
					avatarUrl: null,
					email: null,
					externalWorkspaceId: workspaceId,
				},
				event: {
					_tag: "MessageCreate",
					externalMessageId: `44444444444444444${nth}` as ExternalMessageId,
					externalWebhookId: null,
					content: `in ${nth}`,
					externalReplyToMessageId: null,
					attachments: [],
				},
			})
			yield* ok(
				yield* callRpc(
					dm,
					dmId,
					"message.create",
					{
						channelId: dmId,
						content: `out ${nth}`,
						embeds: null,
						replyToMessageId: null,
						threadChannelId: null,
						authorId: owner,
						deletedAt: null,
					},
					owner,
				),
			)
			return {
				in: rows(dm, `SELECT id FROM messages WHERE content = ?`, `in ${nth}`).length,
				out: objects.chatSyncCalls.filter((each) => each.content === `out ${nth}`).length,
			}
		})
		return { ...world, friend, admin, dmId, as, link, links, copies }
	})

describe.each(["slack", "discord"] as const)("linking a direct message to %s", (provider) => {
	for (const type of ["single", "direct"] as const)
		it(`takes an admin who is in it (${type})`, () =>
			runScoped(
				Effect.gen(function* () {
					const { friend, admin, dmId, link, links } = yield* makeDmWorld(provider, type)
					expect(refusal(yield* link(admin))).toMatchObject({ _tag: "UnauthorizedError" })
					expect(links()).toEqual([])
					yield* ok(yield* link(friend))
					expect(links()).toMatchObject([{ hazelChannelId: dmId }])
				}),
			))

	it("a link copies both ways, pauses, and is made again by someone in it", () =>
		runScoped(
			Effect.gen(function* () {
				const { owner, friend, as, link, links, copies } = yield* makeDmWorld(provider, "direct")
				yield* ok(yield* link(friend))
				expect(yield* copies).toEqual({ in: 1, out: 1 })
				const syncChannelLinkId = links()[0]?.id
				const pause = (isActive: boolean) =>
					Effect.flatMap(
						as(friend, "chatSync.channelLink.update", { syncChannelLinkId, isActive }),
						ok,
					)
				yield* pause(false)
				expect(yield* copies).toEqual({ in: 0, out: 0 })
				yield* pause(true)
				expect(yield* copies).toEqual({ in: 1, out: 1 })
				yield* ok(yield* as(friend, "chatSync.channelLink.delete", { syncChannelLinkId }))
				yield* ok(yield* link(owner))
				expect(links()).toHaveLength(1)
			}),
		))

	it("other channels are linked by any admin", () =>
		runScoped(
			Effect.gen(function* () {
				const { orgId, owner, admin, as, link, links } = yield* makeDmWorld(provider, "single")
				const id = crypto.randomUUID() as ChannelId
				yield* ok(
					yield* as(owner, "channel.create", {
						id,
						name: "private",
						icon: null,
						type: "private",
						organizationId: orgId,
						parentChannelId: null,
						sectionId: null,
					}),
				)
				yield* ok(yield* link(admin, id))
				expect(links()).toMatchObject([{ hazelChannelId: id }])
			}),
		))
})
