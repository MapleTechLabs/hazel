/**
 * `connectShare.member.add` and `member.remove` go by the rules of `channelMember.create` and
 * `channelMember.delete`, on the host's side and the guest's: into a private channel an admin or
 * owner adds people, into a public one any member; people leave by themselves, or an admin or owner
 * removes them.
 */
import { UnauthorizedError } from "@hazel/domain"
import type { ChannelId, UserId } from "@hazel/schema"
import { Cause, Effect, Exit, Option } from "effect"
import { describe, expect, it } from "vitest"
import { accessOf, makeSharedWorld } from "./access-testing"
import { call, directoryUser, ok, orgMemberOf, run, uuid } from "./thread-testing"

const refused = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) &&
	Option.match(Cause.findErrorOption(exit.cause), {
		onNone: () => false,
		onSome: (error) => error instanceof UnauthorizedError,
	})

/** One side of the shared private channel: its owner, an admin, a reader, and two not in it. */
const makeSide = (side: "host" | "guest") =>
	Effect.gen(function* () {
		const world = yield* makeSharedWorld
		const [org, owner, channelId] =
			side === "host"
				? ([world.org, world.owner, world.parentId] as const)
				: ([world.beta, world.guestOwner, world.mountId] as const)
		const [admin, reader, outsider, another] = [uuid(), uuid(), uuid(), uuid()] as [
			UserId,
			UserId,
			UserId,
			UserId,
		]
		for (const user of [admin, reader, outsider, another]) {
			yield* directoryUser(world.objects, user)
			yield* org.join(user)
		}
		yield* org.as(owner, "organizationMember.update", {
			id: orgMemberOf(org.object, admin),
			role: "admin",
		})
		const member = (action: "add" | "remove", by: UserId, userId: UserId) =>
			call(org.object, org.id, `connectShare.member.${action}`, { channelId, userId }, by)
		ok(yield* member("add", owner, reader))
		return {
			...world,
			side: org,
			channelId: channelId as ChannelId,
			sideOwner: owner,
			admin,
			reader,
			outsider,
			another,
			member,
			reads: (user: UserId) => accessOf(org.object, channelId).includes(user),
		}
	})

describe.each(["host", "guest"] as const)("the %s's side of a shared channel", (name) => {
	it("a private channel: an admin or owner adds people", () =>
		run(
			Effect.gen(function* () {
				const { member, reads, sideOwner, admin, reader, outsider, another } = yield* makeSide(name)
				expect(refused(yield* member("add", outsider, outsider))).toBe(true)
				expect(refused(yield* member("add", outsider, another))).toBe(true)
				expect(refused(yield* member("add", reader, outsider))).toBe(true)
				expect([outsider, another].filter(reads)).toEqual([])
				ok(yield* member("add", admin, outsider))
				ok(yield* member("add", sideOwner, another))
				expect([outsider, another].filter(reads)).toEqual([outsider, another])
			}),
		))

	it("people leave by themselves, or an admin or owner removes them", () =>
		run(
			Effect.gen(function* () {
				const { member, reads, sideOwner, admin, reader, outsider } = yield* makeSide(name)
				ok(yield* member("add", admin, outsider))
				expect(refused(yield* member("remove", outsider, reader))).toBe(true)
				expect(refused(yield* member("remove", reader, sideOwner))).toBe(true)
				expect([reader, sideOwner].filter(reads)).toEqual([reader, sideOwner])
				ok(yield* member("remove", outsider, outsider))
				expect(reads(outsider)).toBe(false)
				ok(yield* member("remove", admin, reader))
				expect(reads(reader)).toBe(false)
				// Out of the channel, coming back is an admin's or owner's to give.
				expect(refused(yield* member("add", reader, reader))).toBe(true)
				expect(reads(reader)).toBe(false)
			}),
		))

	it("a public channel: any member adds people, and only an admin or owner removes others", () =>
		run(
			Effect.gen(function* () {
				const { side, channelId, member, reader, outsider, another } = yield* makeSide(name)
				side.object.storage.db
					.prepare(`UPDATE channels SET type = 'public' WHERE id = ?`)
					.run(channelId)
				ok(yield* member("add", outsider, outsider))
				ok(yield* member("add", outsider, another))
				expect(refused(yield* member("remove", outsider, reader))).toBe(true)
			}),
		))
})
