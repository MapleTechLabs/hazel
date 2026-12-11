/**
 * `makeCurrentSession` over real (local) collections and the real live query: a session that names
 * no workspace waits for the organizations' sources, takes the first membership, and keeps it.
 */
import { ClientData, HazelRpc, liveQueryStream } from "@hazel/client-data"
import type { EmptyHold } from "@hazel/client-data"
import { OrganizationId, OrganizationMemberId, UserId } from "@hazel/schema"
import { createCollection, localOnlyCollectionOptions } from "@tanstack/db"
import { Effect, Fiber, Layer, Stream } from "effect"
import { describe, expect, it } from "vitest"
import { CurrentSession, makeCurrentSession } from "./current-session"
import { Navigator } from "./navigator"
import type { Session } from "./session"

const ada = UserId.make("00000001-0000-4000-8000-000000000001")
const older = OrganizationId.make("00000002-0000-4000-8000-000000000001")
const newer = OrganizationId.make("00000002-0000-4000-8000-000000000002")

interface MemberRow {
	readonly id: OrganizationMemberId
	readonly organizationId: OrganizationId
	readonly userId: UserId
	readonly role: "member"
	readonly createdAt: Date
}
interface OrgRow {
	readonly id: OrganizationId
	readonly name: string
	readonly slug: string
	readonly logoUrl: null
}

const memberIn = (organizationId: OrganizationId, n: number, day: number): MemberRow => ({
	id: OrganizationMemberId.make(`00000003-0000-4000-8000-00000000000${n}`),
	organizationId,
	userId: ada,
	role: "member",
	createdAt: new Date(Date.UTC(2026, 0, day)),
})
const org = (id: OrganizationId, slug: string): OrgRow => ({ id, name: slug, slug, logoUrl: null })

/** The organizations' sources: unsettled until `settle`. */
const sources = () => {
	let isSettled = false
	const listeners = new Set<() => void>()
	const hold: EmptyHold = {
		isSettled: () => isSettled,
		subscribe: (onChange) => {
			listeners.add(onChange)
			return () => void listeners.delete(onChange)
		},
	}
	const settle = () => {
		isSettled = true
		for (const listener of listeners) listener()
	}
	return { hold, settle }
}

const until = (check: () => boolean) =>
	Effect.gen(function* () {
		for (let tries = 0; tries < 200 && !check(); tries++) yield* Effect.sleep("5 millis")
		expect(check()).toBe(true)
	})

describe("makeCurrentSession, with no workspace given", () => {
	it("takes the first membership once the sources settle, and keeps it when it is lost", async () => {
		const members = createCollection(localOnlyCollectionOptions<MemberRow>({ getKey: (row) => row.id }))
		const organizations = createCollection(
			localOnlyCollectionOptions<OrgRow>({ getKey: (row) => row.id }),
		)
		const { hold, settle } = sources()
		// SAFETY: `makeCurrentSession` reads only these two collections, the live query and the hold.
		const data = {
			collections: { organizationMemberCollection: members, organizationCollection: organizations },
			liveQueryStream,
			orgSourcesSettled: hold,
		} as never
		// SAFETY: the session reads only these fields of `user.me`.
		const me: never = {
			id: ada,
			firstName: "Ada",
			lastName: "",
			email: "ada@example.com",
			avatarUrl: null,
			isOnboarded: true,
		} as never
		const sessions: Array<Session> = []
		await Effect.runPromise(
			Effect.gen(function* () {
				const session = yield* makeCurrentSession(me, null)
				const current = yield* Effect.provide(Effect.service(CurrentSession), session.layer)
				const fiber = yield* Effect.forkChild(
					Stream.runForEach(current.changes, (next) => Effect.sync(() => sessions.push(next))),
				)
				// A partial answer: only the newer workspace has synced.
				members.insert([memberIn(older, 1, 1), memberIn(newer, 2, 2)])
				organizations.insert(org(newer, "newer"))
				yield* Effect.sleep("30 millis")
				// Nothing yet: not the newer one, and not a session with none (which would onboard).
				expect(sessions).toEqual([])
				// Settled, with every organization: the first membership.
				organizations.insert(org(older, "older"))
				settle()
				yield* until(() => sessions.at(-1)?.organization?.id === older)
				// Lost: no workspace, not the next one.
				members.delete(memberIn(older, 1, 1).id)
				yield* until(() => sessions.at(-1)?.organization === null)
				expect(sessions.some((next) => next.organization?.id === newer)).toBe(false)
				yield* Fiber.interrupt(fiber)
			}).pipe(
				Effect.scoped,
				Effect.provide(
					Layer.mergeAll(
						Layer.succeed(ClientData, data),
						// SAFETY: `refreshUser` is never run here.
						Layer.succeed(HazelRpc, (() => Effect.never) as never),
						// SAFETY: no workspace is picked from the list here, so nothing navigates.
						Layer.succeed(Navigator, {} as never),
					),
				),
			),
		)
	})
})
