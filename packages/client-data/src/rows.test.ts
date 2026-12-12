import { Channel, JsonDate, Organization } from "@hazel/domain/models"
import { createEffectCollection, sourceSet, SyncHub } from "@hazel/effect-db-collection"
import { fakeSockets } from "@hazel/effect-db-collection/testing"
import { createLiveQueryCollection } from "@tanstack/db"
import { Context, DateTime, Logger, Schema } from "effect"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { makeCollections } from "./collections"
import { holdsJsonDate, reviveDates, syncedRow } from "./rows"
import { makeSync } from "./sync"

const channelRow = {
	id: "00000000-0000-4000-8000-0000000000c1",
	name: "general",
	icon: null,
	type: "public",
	organizationId: "00000000-0000-4000-8000-0000000000aa",
	parentChannelId: null,
	sectionId: null,
	lastMessageAt: "2026-11-02T08:30:00.000Z",
	lastMessageAuthorId: null,
	lastMessagePreview: null,
	createdAt: "2026-11-01T10:00:00.000Z",
	updatedAt: null,
	deletedAt: null,
}

describe("syncedRow", () => {
	it("decodes a wire row's timestamps to Dates", () => {
		const row = Schema.decodeUnknownSync(syncedRow(Channel.Schema))(channelRow)
		expect(row.createdAt).toBeInstanceOf(Date)
		expect(row.createdAt.toISOString()).toBe("2026-11-01T10:00:00.000Z")
		expect(row.lastMessageAt).toBeInstanceOf(Date)
		expect(row.lastMessageAt?.getTime()).toBe(Date.parse("2026-11-02T08:30:00.000Z"))
		expect(row.updatedAt).toBeNull()
		expect(row.deletedAt).toBeNull()
	})

	it("keeps a timestamp the model lets an older backend omit optional", () => {
		const decode = Schema.decodeUnknownSync(syncedRow(Organization.Schema))
		const organization = {
			id: "00000000-0000-4000-8000-0000000000aa",
			name: "Hazel",
			slug: "hazel",
			logoUrl: null,
			settings: null,
			isPublic: false,
			createdAt: "2026-11-01T10:00:00.000Z",
			updatedAt: null,
			deletedAt: null,
		}
		expect(decode(organization)).not.toHaveProperty("readStateSince")
		const since = decode({ ...organization, readStateSince: "2026-11-02T08:30:00.000Z" }).readStateSince
		expect(since).toBeInstanceOf(Date)
		expect(since?.toISOString()).toBe("2026-11-02T08:30:00.000Z")
	})

	it("parses text as the models do: a time with no zone is UTC", () => {
		const decode = Schema.decodeUnknownSync(syncedRow(Schema.Struct({ at: JsonDate })))
		expect(decode({ at: "2026-11-01 10:00:00" }).at.toISOString()).toBe("2026-11-01T10:00:00.000Z")
		expect(
			DateTime.toEpochMillis(Schema.decodeUnknownSync(JsonDate)("2026-11-01 10:00:00") as DateTime.Utc),
		).toBe(Date.parse("2026-11-01T10:00:00.000Z"))
	})

	it("keeps a Date as it is, and refuses text that is no date", () => {
		const decode = Schema.decodeUnknownSync(syncedRow(Schema.Struct({ at: JsonDate })))
		const at = new Date("2026-11-01T10:00:00.000Z")
		expect(decode({ at }).at.getTime()).toBe(at.getTime())
		expect(() => decode({ at: "yesterday" })).toThrow()
	})

	it("leaves no DateTime in any collection's rows", async () => {
		const sync = makeSync({
			baseUrl: "https://sync.test",
			getToken: async () => "token",
			invalidateToken: () => {},
			WebSocket: fakeSockets().WebSocket,
			subscribeOnline: () => () => {},
			snapshots: undefined,
		})
		const collections = Object.entries(makeCollections({ sync, persist: undefined }))
		expect(collections.length).toBeGreaterThan(50)
		for (const [name, collection] of collections) {
			const schema: unknown = collection.config.schema
			expect(Schema.isSchema(schema) && !holdsJsonDate(schema.ast), name).toBe(true)
		}
		await Promise.all(collections.map(([, collection]) => collection.cleanup()))
		sync.syncHub.close()
	})

	it("leaves the wire form the server encodes unchanged", () => {
		const wire = Schema.encodeUnknownSync(Channel.Schema)(
			Schema.decodeUnknownSync(Channel.Schema)(channelRow),
		)
		expect(wire).toEqual(channelRow)
	})
})

describe("reviveDates", () => {
	const revive = reviveDates(Channel.Schema)

	it("turns a cached row's text or epoch ms timestamps into Dates", () => {
		const cached = {
			...channelRow,
			createdAt: "2026-11-01T10:00:00.000Z",
			lastMessageAt: 1_793_000_000_000,
		}
		const revived = revive(cached)
		expect(revived.createdAt).toEqual(new Date("2026-11-01T10:00:00.000Z"))
		expect(revived.lastMessageAt).toEqual(new Date(1_793_000_000_000))
		expect(revived.name).toBe("general")
	})

	it("revives a cached row that lacks a timestamp the model lets be absent", () => {
		const cached = {
			id: "00000000-0000-4000-8000-0000000000aa",
			name: "Hazel",
			createdAt: "2026-11-01T10:00:00.000Z",
			updatedAt: null,
			deletedAt: null,
		}
		const revived = reviveDates(Organization.Schema)(cached)
		expect(revived.createdAt).toEqual(new Date("2026-11-01T10:00:00.000Z"))
		expect(revived).not.toHaveProperty("readStateSince")
	})

	it("returns the row itself when its timestamps are Dates already", () => {
		const row = { ...channelRow, createdAt: new Date(), lastMessageAt: null }
		expect(revive(row)).toBe(row)
	})
})

describe("a synced collection", () => {
	it("orders wire rows by their decoded createdAt", async () => {
		const Event = Schema.Struct({ id: Schema.String, createdAt: JsonDate })
		const sockets = fakeSockets()
		const hub = new SyncHub({
			baseUrl: "https://sync.test",
			getToken: async () => "token",
			WebSocket: sockets.WebSocket,
			releaseGraceMs: 0,
			services: Context.make(Logger.CurrentLoggers, new Set()),
		})
		const events = createEffectCollection({
			table: "events",
			schema: syncedRow(Event),
			getKey: (row) => row.id,
			hub,
			sources: sourceSet(["org:a"]),
		})
		const ordered = createLiveQueryCollection((q) =>
			q.from({ event: events }).orderBy(({ event }) => event.createdAt, "asc"),
		)
		onTestFinished(async () => {
			await ordered.cleanup()
			await events.cleanup()
			hub.close()
		})
		ordered.preload()
		await vi.waitFor(() => expect(sockets.latest("/sync/org/a")).toBeDefined())
		// Out of order, and in an order text sorting would get wrong (a time with no zone).
		sockets.latest("/sync/org/a")!.snapshot(1, {
			events: [
				{ id: "late", createdAt: "2026-11-03T00:00:00.000Z" },
				{ id: "early", createdAt: "2026-11-01 00:00:00" },
				{ id: "middle", createdAt: "2026-11-02T00:00:00.000Z" },
			],
		})
		await vi.waitFor(() =>
			expect(ordered.toArray.map((row) => row.id)).toEqual(["early", "middle", "late"]),
		)
		expect(events.toArray.every((row) => row.createdAt instanceof Date)).toBe(true)
	})
})
