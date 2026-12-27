/** A guest organization's mount between accepting the share and the host's first word on it. */
import { CreateDmChannelRequest } from "@hazel/domain/rpc"
import type { ChannelId, ConnectInviteId, UserId } from "@hazel/schema"
import { Cause, Effect, Exit, Option } from "effect"
import { describe, expect, it } from "vitest"
import type { HazelRpcTag } from "../../rpc/dispatch"
import { accessOf, viewersOf } from "./access-testing"
import { channelTarget, orgTarget } from "./kinds"
import {
	call,
	directoryUser,
	firstRow,
	makeOrg,
	makeWorld,
	membershipOf,
	ok,
	orgMemberOf,
	rows,
	run,
	uuid,
} from "./thread-testing"

const refusal = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined

const unauthorized = expect.objectContaining({ _tag: "UnauthorizedError" })

/** A group message or private channel, shared with an organization that accepts while the host is silent. */
const makeWaitingWorld = (type: "direct" | "private") =>
	Effect.gen(function* () {
		const world = yield* makeWorld()
		const { objects, org, owner, follower, parentId } = world
		const hostId: ChannelId =
			type === "private"
				? parentId
				: (yield* org.as(
						owner,
						"channel.createDm",
						new CreateDmChannelRequest({
							participantIds: [follower],
							type: "direct",
							organizationId: org.id,
						}),
					)).data.id
		const [accepter, admin, member] = [uuid(), uuid(), uuid()] as [UserId, UserId, UserId]
		yield* Effect.forEach([accepter, admin, member], (id) => directoryUser(objects, id))
		const beta = yield* makeOrg(objects, "beta", accepter, [admin, member])
		yield* beta.as(accepter, "organizationMember.update", {
			id: orgMemberOf(beta.object, admin),
			role: "admin",
		})
		const share = Effect.gen(function* () {
			const inviteId: ConnectInviteId = (yield* org.as(owner, "connectShare.invite.create", {
				channelId: hostId,
				target: { kind: "slug", value: "beta" },
				allowGuestMemberAdds: true,
			})).data.id
			objects.setUnreachable(orgTarget(org.id), true)
			yield* beta.as(accepter, "connectShare.invite.accept", {
				inviteId,
				guestOrganizationId: beta.id,
			})
			return firstRow<{ id: ChannelId }>(
				beta.object,
				`SELECT channelId AS id FROM connect_conversation_channels WHERE organizationId = ? AND isActive = 1`,
				beta.id,
			).id
		})
		const host = yield* objects.get(channelTarget(hostId))
		/** The host is reached again, and everything waiting is delivered. */
		const hostAnswers = Effect.gen(function* () {
			objects.setUnreachable(orgTarget(org.id), false)
			for (let round = 0; round < 5; round++)
				for (const object of [beta.object, org.object, host]) {
					object.storage.db.prepare(`UPDATE _outbox SET next_at = 0 WHERE status = 'pending'`).run()
					yield* object.alarm
				}
		})
		const ask = (user: UserId, tag: HazelRpcTag, payload: unknown) =>
			call(beta.object, beta.id, tag, payload, user)
		const join = (user: UserId, channelId: ChannelId) => ask(user, "channelMember.create", { channelId })
		const add = (by: UserId, channelId: ChannelId, userId: UserId) =>
			ask(by, "connectShare.member.add", { channelId, userId })
		const typeOf = (channelId: ChannelId) =>
			firstRow<{ type: string }>(beta.object, `SELECT type FROM channels WHERE id = ?`, channelId).type
		return {
			...world,
			beta,
			accepter,
			admin,
			member,
			host,
			hostId,
			share,
			hostAnswers,
			join,
			add,
			typeOf,
		}
	})

describe("a mount before the host's first word", () => {
	it("a group message: takes nobody more, then goes by who is in it", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWaitingWorld("direct")
				const { org, beta, owner, follower, accepter, admin, member, host } = world
				const { share, hostAnswers, join, add, typeOf } = world
				const mountId = yield* share
				expect(typeOf(mountId)).toBe("private")
				expect(refusal(yield* join(admin, mountId))).toEqual(unauthorized)
				expect(refusal(yield* add(admin, mountId, admin))).toEqual(unauthorized)
				expect(refusal(yield* add(accepter, mountId, member))).toEqual(unauthorized)
				expect(accessOf(beta.object, mountId)).toEqual([accepter])

				yield* hostAnswers
				expect(typeOf(mountId)).toBe("direct")
				expect(refusal(yield* join(admin, mountId))).toEqual(unauthorized)
				expect(accessOf(beta.object, mountId)).toEqual([accepter])
				expect(viewersOf(host)).toEqual([owner, follower, accepter].sort())
				ok(yield* add(accepter, mountId, member))
				yield* hostAnswers
				expect(viewersOf(host)).toEqual([owner, follower, accepter, member].sort())
				expect(rows(org.object, `SELECT id FROM _outbox WHERE status = 'dead'`)).toEqual([])
			}),
		))

	it("a private channel: an admin joins once the host has answered", () =>
		run(
			Effect.gen(function* () {
				const { beta, accepter, admin, member, share, hostAnswers, join, add } =
					yield* makeWaitingWorld("private")
				const mountId = yield* share
				expect(refusal(yield* join(admin, mountId))).toEqual(unauthorized)
				yield* hostAnswers
				ok(yield* join(admin, mountId))
				ok(yield* add(accepter, mountId, member))
				expect(accessOf(beta.object, mountId)).toEqual([accepter, admin, member].sort())
			}),
		))

	it("whoever accepted keeps their membership meanwhile", () =>
		run(
			Effect.gen(function* () {
				const world = yield* makeWaitingWorld("private")
				const { beta, accepter, share, join } = world
				const mountId = yield* share
				const again = ok(yield* join(accepter, mountId))
				expect(again.data.id).toBe(membershipOf({ ...world, org: beta }, mountId, accepter))
				expect(accessOf(beta.object, mountId)).toEqual([accepter])
			}),
		))

	it("a second share waits for its own word, not the first one's", () =>
		run(
			Effect.gen(function* () {
				const { beta, accepter, admin, share, hostAnswers, join, typeOf } =
					yield* makeWaitingWorld("direct")
				yield* share
				yield* hostAnswers
				const { conversationId } = firstRow<{ conversationId: string }>(
					beta.object,
					`SELECT conversationId FROM connect_conversation_channels WHERE organizationId = ?`,
					beta.id,
				)
				yield* beta.as(accepter, "connectShare.organization.disconnect", {
					conversationId,
					organizationId: beta.id,
				})
				yield* hostAnswers
				const secondId = yield* share
				expect(typeOf(secondId)).toBe("private")
				expect(refusal(yield* join(admin, secondId))).toEqual(unauthorized)
				yield* hostAnswers
				expect(typeOf(secondId)).toBe("direct")
			}),
		))

	it("a mount from before, and one whose host stays silent for a day, take people", () =>
		run(
			Effect.gen(function* () {
				const { beta, admin, member, share, join, add } = yield* makeWaitingWorld("private")
				const mountId = yield* share
				const settling = () =>
					rows<{ key: string }>(
						beta.object,
						`SELECT key FROM _object_meta WHERE key LIKE 'connectMountSettling:%'`,
					)
				expect(settling()).toHaveLength(1)
				const age = (ms: number) =>
					beta.object.storage.db
						.prepare(`UPDATE _object_meta SET value = ? WHERE key LIKE 'connectMountSettling:%'`)
						.run(String(Date.now() - ms))
				age(23 * 60 * 60 * 1000)
				expect(refusal(yield* join(admin, mountId))).toEqual(unauthorized)
				age(24 * 60 * 60 * 1000)
				ok(yield* join(admin, mountId))

				// One accepted before mounts were marked.
				beta.object.storage.db
					.prepare(`DELETE FROM _object_meta WHERE key LIKE 'connectMountSettling:%'`)
					.run()
				ok(yield* add(admin, mountId, member))
			}),
		))

	it("a mount that ends before the host's first word is the organization's own channel again", () =>
		run(
			Effect.gen(function* () {
				const { objects, beta, accepter, admin, member, share, join } =
					yield* makeWaitingWorld("private")
				const mountId = yield* share
				expect(refusal(yield* join(admin, mountId))).toEqual(unauthorized)
				const { conversationId } = firstRow<{ conversationId: string }>(
					beta.object,
					`SELECT conversationId FROM connect_conversation_channels WHERE organizationId = ?`,
					beta.id,
				)
				yield* beta.as(accepter, "connectShare.organization.disconnect", {
					conversationId,
					organizationId: beta.id,
				})
				ok(yield* join(admin, mountId))
				expect(accessOf(beta.object, mountId)).toEqual([accepter, admin].sort())

				// Shared onward it has a host mount, which waits for nobody.
				const outsider = uuid() as UserId
				yield* directoryUser(objects, outsider)
				yield* makeOrg(objects, "gamma", outsider, [])
				yield* beta.as(accepter, "connectShare.invite.create", {
					channelId: mountId,
					target: { kind: "slug", value: "gamma" },
					allowGuestMemberAdds: true,
				})
				expect(
					rows<{ role: string }>(
						beta.object,
						`SELECT role FROM connect_conversation_channels WHERE channelId = ? AND isActive = 1`,
						mountId,
					),
				).toEqual([{ role: "host" }])
				yield* beta.as(accepter, "organizationMember.update", {
					id: orgMemberOf(beta.object, member),
					role: "admin",
				})
				ok(yield* join(member, mountId))
			}),
		))
})
