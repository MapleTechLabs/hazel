/** The fields of a connection's and a link's free-form columns that clients get. */
import { inspect } from "node:util"
import type { ExternalChannelId, SyncChannelLinkId, SyncConnectionId } from "@hazel/schema"
import { Discord } from "@hazel/integrations"
import { ConfigProvider, Effect, Exit, Layer, Logger, Tracer } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { HazelRpcTag } from "../../rpc/dispatch"
import { makeTestObjects } from "../../worker/objects/testing"
import { makeOrgSource } from "../../worker/objects/sources/org-source"
import { readChatSyncLinks } from "./chat-sync-channel"
import { makeDiscordClient } from "./providers/discord/client"
import { callRpc, makeChatSyncWorld, ok, rows, runScoped } from "./testing-world"

afterEach(() => vi.unstubAllGlobals())

const GUILD = "111111111111111111"
const CHANNEL = "222222222222222222" as ExternalChannelId
const WEBHOOK_ID = "700000000000000001"

/** Everything a link may hold; `stored-` marks what stays on the server. */
const STORED = {
	outboundIdentity: {
		strategy: "webhook",
		providers: {
			discord: { kind: "discord.webhook", webhookId: WEBHOOK_ID, webhookToken: "stored-token" },
			slack: { kind: "slack.webhook", webhookUrl: "https://hooks.example.com/stored-path" },
		},
	},
	discordGuildVerified: true,
	webhookPermission: { status: "allowed", checkedAt: "2026-12-01T00:00:00.000Z", reason: "stored-reason" },
	laterField: "stored-later",
}
const PERMISSION = { webhookPermission: { status: "allowed", checkedAt: "2026-12-01T00:00:00.000Z" } }

interface Row {
	readonly id?: unknown
	readonly settings?: unknown
	readonly metadata?: unknown
}

const makeWorld = Effect.gen(function* () {
	const world = yield* makeChatSyncWorld({
		objects: yield* makeTestObjects,
		provider: "discord",
		workspaceId: GUILD,
		externalChannelId: CHANNEL,
	})
	const rpc = <A>(tag: HazelRpcTag, payload: unknown) =>
		callRpc(world.org, world.orgId, tag, payload, world.owner).pipe(
			Effect.flatMap(ok),
			Effect.map((value) => value as A),
		)
	/** The rows of `table` as they are streamed to the owner. */
	const streamed = (table: string) =>
		world.org
			.run(
				makeOrgSource(world.org.storage.sql)
					.tables.find((entry) => entry.name === table)!
					.load({ userId: world.owner } as never, "all"),
			)
			// SAFETY: a streamed row is its table's columns.
			.pipe(Effect.map((loaded) => loaded.map(({ row }) => row as Row)))
	/** The channel saves new settings of its link (what a delivery does). */
	const saveSettings = (settings: Record<string, unknown>) =>
		world.org.applyEffect({
			objectId: world.orgId,
			kind: "org.chatSyncLinkSettings",
			payload: { channelLinkId: world.channelLinkId, settings },
			key: crypto.randomUUID(),
			sender: { kind: "channel", id: world.channelId },
		})
	const storedSettings = (id: SyncChannelLinkId) =>
		JSON.parse(
			rows<{ settings: string }>(
				world.org,
				`SELECT settings FROM chat_sync_channel_links WHERE id = ?`,
				id,
			)[0]!.settings,
		) as unknown
	return { ...world, rpc, streamed, saveSettings, storedSettings }
})

/** What a failed span reports; a successful one reports no value. */
const failureOf = (status: Tracer.SpanStatus) =>
	status._tag === "Ended" && Exit.isFailure(status.exit) ? status.exit.cause : null

/** Records spans and logs as text. */
const makeRecorder = () => {
	const recorded: Array<unknown> = []
	const tracer = Tracer.make({
		span: (options) => {
			const span = new Tracer.NativeSpan(options)
			recorded.push(span)
			return span
		},
	})
	const logger = Logger.make(({ message, cause }) => void recorded.push([message, cause]))
	return {
		through: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
			effect.pipe(Effect.withTracer(tracer), Effect.provide(Logger.layer([logger]))),
		text: () =>
			recorded
				.map((entry) =>
					entry instanceof Tracer.NativeSpan
						? inspect(
								[entry.name, [...entry.attributes], entry.events, failureOf(entry.status)],
								{
									depth: 30,
								},
							)
						: inspect(entry, { depth: 30 }),
				)
				.join("\n"),
	}
}

describe("the fields of a channel link", () => {
	it("a streamed row and every answer hold the known ones; the stored settings keep all", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.saveSettings(STORED)

				const [streamed] = yield* world.streamed("chat_sync_channel_links")
				expect(streamed).toMatchObject({ id: world.channelLinkId, hazelChannelId: world.channelId })
				expect(streamed?.settings).toEqual(PERMISSION)

				const listed = yield* world.rpc<{ data: ReadonlyArray<Row> }>("chatSync.channelLink.list", {
					syncConnectionId: world.syncConnectionId,
				})
				expect(listed.data.map((link) => link.settings)).toEqual([PERMISSION])

				const updated = yield* world.rpc<{ data: Row }>("chatSync.channelLink.update", {
					syncChannelLinkId: world.channelLinkId,
					direction: "hazel_to_external",
				})
				expect(updated.data.settings).toEqual(PERMISSION)

				expect(world.storedSettings(world.channelLinkId)).toEqual(STORED)
			}),
		))

	it("a new link's answer holds the known ones", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld
				yield* world.rpc("chatSync.channelLink.delete", { syncChannelLinkId: world.channelLinkId })
				const created = yield* world.rpc<{ data: Row & { id: SyncChannelLinkId } }>(
					"chatSync.channelLink.create",
					{
						organizationId: world.orgId,
						syncConnectionId: world.syncConnectionId,
						hazelChannelId: world.channelId,
						externalChannelId: "222222222222222223",
						settings: STORED,
					},
				)
				expect(created.data.settings).toEqual(PERMISSION)
				expect(world.storedSettings(created.data.id)).toMatchObject({
					outboundIdentity: STORED.outboundIdentity,
				})
			}),
		))

	it("settings without a known field, or with one of another shape, are sent empty", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld
				for (const settings of [
					{},
					{ laterField: "stored-later" },
					{ webhookPermission: "stored-text", email: ["stored-text"] },
					{
						webhookPermission: { status: { stored: 1 } },
						email: { displayName: 1, replyTo: null },
					},
				]) {
					yield* world.saveSettings(settings)
					const [streamed] = yield* world.streamed("chat_sync_channel_links")
					expect(streamed?.settings).toEqual({})
				}
			}),
		))
})

describe("the fields of a connection", () => {
	it("a streamed row and every answer hold no free-form ones", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld
				// An org has one connection to a provider: this one replaces the world's.
				yield* world.rpc("chatSync.connection.delete", { syncConnectionId: world.syncConnectionId })
				const created = yield* world.rpc<{ data: Row }>("chatSync.connection.create", {
					organizationId: world.orgId,
					provider: "discord",
					externalWorkspaceId: GUILD,
					externalWorkspaceName: "Other",
					settings: { laterField: "stored-setting" },
					metadata: { laterField: "stored-metadata" },
				})
				expect([created.data.settings, created.data.metadata]).toEqual([null, null])
				const listed = yield* world.rpc<{ data: ReadonlyArray<Row> }>("chatSync.connection.list", {
					organizationId: world.orgId,
				})
				const streamed = yield* world.streamed("chat_sync_connections")
				expect(listed.data.length).toBeGreaterThan(0)
				expect(streamed.length).toBe(listed.data.length)
				expect(inspect([listed, streamed], { depth: 10 })).not.toContain("stored-")
			}),
		))

	it("an email inbox keeps its address, name and reply address", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const inbox = yield* world.rpc<{
					connection: Row & { id: SyncConnectionId }
					link: Row & { id: SyncChannelLinkId }
					inboundAddress: string
				}>("chatSync.email.create", {
					organizationId: world.orgId,
					displayName: "Acme Support",
					supportAddress: "support@acme.test",
					hazelChannelId: world.channelId,
				})
				const metadata = { inboundAddress: inbox.inboundAddress }
				expect(inbox.connection.metadata).toEqual(metadata)
				expect(inbox.link.settings).toEqual({
					email: { displayName: "Acme Support", replyTo: "support@acme.test" },
				})

				world.org.storage.db
					.prepare(`UPDATE chat_sync_connections SET metadata = ?, settings = ? WHERE id = ?`)
					.run(
						JSON.stringify({ ...metadata, laterField: "stored-metadata" }),
						`{"laterField":"stored-setting"}`,
						inbox.connection.id,
					)
				const updated = yield* world.rpc<{ connection: Row; link: Row; inboundAddress: string }>(
					"chatSync.email.update",
					{
						organizationId: world.orgId,
						syncConnectionId: inbox.connection.id,
						displayName: "Acme Help",
					},
				)
				const email = { displayName: "Acme Help", replyTo: "support@acme.test" }
				expect(updated.inboundAddress).toBe(inbox.inboundAddress)
				expect(updated.connection).toMatchObject({ settings: null, metadata })
				expect(updated.link.settings).toEqual({ email })
				expect(world.storedSettings(inbox.link.id)).toMatchObject({
					email,
					outboundIdentity: { strategy: "webhook" },
				})

				const connections = yield* world.streamed("chat_sync_connections")
				expect(connections.find((row) => row.id === inbox.connection.id)).toMatchObject({
					settings: null,
					metadata,
				})
				const links = yield* world.streamed("chat_sync_channel_links")
				expect(links.find((row) => row.id === inbox.link.id)?.settings).toEqual({ email })
			}),
		))
})

describe("copying to Discord", () => {
	it("posts through the link's stored webhook after a client changed the link", () =>
		runScoped(
			Effect.gen(function* () {
				const world = yield* makeWorld
				const recorder = makeRecorder()
				yield* recorder.through(world.saveSettings(STORED))
				yield* world.rpc("chatSync.channelLink.update", {
					syncChannelLinkId: world.channelLinkId,
					direction: "hazel_to_external",
				})
				yield* world.settle

				const requests: Array<string> = []
				vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
					const request = new Request(input, init)
					requests.push(
						`${request.method} ${request.url.replace("https://discord.com/api/v10", "")}`,
					)
					return Response.json({ id: "100000000000000010" })
				})
				const held = yield* world.channel.run(readChatSyncLinks)
				const id = yield* Effect.gen(function* () {
					const client = yield* makeDiscordClient
					return yield* client.postMessage(
						{ link: held.links[0]!, saveSettings: () => Effect.die("nothing to save") },
						{
							content: "hi",
							attachments: [],
							replyToExternalMessageId: undefined,
							author: { name: "Olive Owner", avatarUrl: null },
						} as never,
					)
				}).pipe(
					recorder.through,
					Effect.provide(
						Layer.mergeAll(
							Discord.DiscordApiClient.layer,
							ConfigProvider.layer(ConfigProvider.fromUnknown({ DISCORD_BOT_TOKEN: "bot" })),
						),
					),
					Effect.orDie,
				)
				expect(id).toBe("100000000000000010")
				expect(requests).toEqual([`POST /webhooks/${WEBHOOK_ID}/stored-token?wait=true`])
				expect(recorder.text()).toContain("OrgObject.chatSyncLinkSettings")
				expect(recorder.text()).not.toContain("stored-")
			}),
		))
})
