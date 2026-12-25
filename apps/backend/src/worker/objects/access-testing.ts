/**
 * For the access tests, over the thread tests' world (`./thread-testing.ts`): who the stores let
 * read, what a sync socket shows, and the world's channel shared with a second organization.
 */
import { Database, SQLite, schema } from "@hazel/db"
import type { ChannelId, UserId } from "@hazel/schema"
import { type FakeSocket, makeFakeSocket, sqliteClientLayer } from "@hazel/sync-do/testing"
import { Effect, Layer } from "effect"
import { expect } from "vitest"
import { ChannelAccessSyncService } from "../../services/channel-access-sync"
import type { TestObject } from "./testing"
import { directoryUser, firstRow, makeOrg, makeWorld, rows, uuid } from "./thread-testing"

export const accessOf = (org: TestObject, channelId: ChannelId) =>
	rows<{ userId: UserId }>(org, `SELECT userId FROM channel_access WHERE channelId = ?`, channelId)
		.map((row) => row.userId)
		.sort()

export const viewersOf = (object: TestObject) =>
	rows<{ userId: UserId }>(object, `SELECT userId FROM channel_viewers`)
		.map((row) => row.userId)
		.sort()

export const open = (object: TestObject, userId: UserId) =>
	Effect.gen(function* () {
		const socket = makeFakeSocket()
		expect(yield* object.adopt(socket, { userId, expiresAt: null })).toBe("accepted")
		yield* object.onMessage(socket, JSON.stringify({ _tag: "Hello", since: null }))
		return socket
	})

/** The channels a client holds after applying every frame it was sent. */
export const channelsShown = (socket: FakeSocket) => {
	const shown = new Set<string>()
	for (const frame of socket.frames() as Array<any>) {
		if (frame._tag === "Begin" && frame.reset === true) shown.clear()
		if (frame._tag !== "Rows" || frame.table !== "channels") continue
		for (const row of frame.upserts) shown.add(row.id)
		for (const key of frame.deletes) shown.delete(key)
	}
	return shown
}

export const messagesSent = (socket: FakeSocket) =>
	(socket.frames() as Array<any>)
		.filter((frame) => frame._tag === "Rows" && frame.table === "messages")
		.flatMap((frame) => frame.upserts.map((row: { content: string }) => row.content) as Array<string>)

/** Run `effect` on the organization's own tables, outside a request. */
export const onTables = <A, E>(
	object: TestObject,
	effect: Effect.Effect<A, E, Database.Database | ChannelAccessSyncService>,
) =>
	effect.pipe(
		Effect.provide(
			ChannelAccessSyncService.layer.pipe(
				Layer.provideMerge(Database.layerSqlite),
				Layer.provideMerge(sqliteClientLayer(object.storage)),
			),
		),
	)

/** The full recompute: every channel by the rules, then every thread from its parent. */
export const recomputeAll = (object: TestObject) =>
	onTables(
		object,
		Effect.gen(function* () {
			const db = yield* Database.Database
			const access = yield* ChannelAccessSyncService
			const channels = yield* db.run(SQLite.from(schema.channelsTable).select("id", "type"))
			const [threads, others] = [
				channels.filter((channel) => channel.type === "thread"),
				channels.filter((channel) => channel.type !== "thread"),
			]
			yield* Effect.forEach([...others, ...threads], (channel) => access.syncChannel(channel.id))
		}),
	)

/** The world's channel shared with a second organization, whose owner reads it. */
export const makeSharedWorld = Effect.gen(function* () {
	const world = yield* makeWorld()
	const { objects, org, owner, parentId } = world
	const [guestOwner, guest] = [uuid(), uuid()] as [UserId, UserId]
	yield* Effect.forEach([guestOwner, guest], (id) => directoryUser(objects, id))
	const beta = yield* makeOrg(objects, "beta", guestOwner, [guest])
	const invite = yield* org.as(owner, "connectShare.invite.create", {
		channelId: parentId,
		target: { kind: "slug", value: "beta" },
		allowGuestMemberAdds: true,
	})
	yield* beta.as(guestOwner, "connectShare.invite.accept", {
		inviteId: invite.data.id,
		guestOrganizationId: beta.id,
	})
	const mountId = firstRow<{ id: ChannelId }>(
		beta.object,
		`SELECT channelId AS id FROM connect_conversation_channels WHERE role = 'guest'`,
	).id
	return { ...world, beta, guestOwner, guest, mountId }
})
