import { describe, expect, it } from "@effect/vitest"
import { Discord } from "@hazel/integrations"
import {
	ExternalChannelId,
	ExternalMessageId,
	OrganizationId,
	SyncChannelLinkId,
	SyncConnectionId,
} from "@hazel/schema"
import { ConfigProvider, Effect, Layer } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { recordTelemetry } from "../../../../test/recorded-telemetry"
import type { ChatSyncLinkContext } from "../../provider"
import { isRetryableSyncFailure } from "../../chat-sync-outbound"
import { makeDiscordClient } from "./client"
import { isTokenRefused, isUnavailable } from "./guilds"

const TEXT = "marker-provider-text"
const id = "100000000000000001"

const against = <A, E, R>(
	respond: () => Response | "offline",
	effect: Effect.Effect<A, E, R | Discord.DiscordApiClient>,
) =>
	Effect.gen(function* () {
		const telemetry = recordTelemetry()
		const http = HttpClient.make((request) => {
			const answer = respond()
			return answer === "offline"
				? Effect.fail(
						new HttpClientError.HttpClientError({
							reason: new HttpClientError.TransportError({ request }),
						}),
					)
				: Effect.succeed(HttpClientResponse.fromWeb(request, answer))
		})
		const error = yield* effect.pipe(
			Effect.flip,
			Effect.provide(
				Layer.effect(Discord.DiscordApiClient, Discord.DiscordApiClient.make).pipe(
					Layer.provideMerge(
						Layer.mergeAll(
							telemetry.layer,
							Layer.succeed(HttpClient.HttpClient, http),
							ConfigProvider.layer(
								ConfigProvider.fromUnknown({ DISCORD_BOT_TOKEN: "bot-token" }),
							),
						),
					),
				),
			),
		)
		return { error, recorded: telemetry.text() }
	})

const refusal = (status: number) => () => Response.json({ message: TEXT, code: 50035 }, { status })

type Api = Discord.DiscordApiClient["Service"]
const calls: ReadonlyArray<readonly [string, (api: Api) => Effect.Effect<unknown, unknown>]> = [
	["getAccountInfo", (api) => api.getAccountInfo("token")],
	["listGuilds", (api) => api.listGuilds("token")],
	["listGuildChannels", (api) => api.listGuildChannels(id, "token")],
	["getChannelGuildId", (api) => api.getChannelGuildId(id, "token")],
	["listMessages", (api) => api.listMessages({ channelId: id, limit: 1, botToken: "token" })],
	["createMessage", (api) => api.createMessage({ channelId: id, content: "hi", botToken: "token" })],
	["createWebhook", (api) => api.createWebhook({ channelId: id, botToken: "token" })],
	[
		"createThread",
		(api) => api.createThread({ channelId: id, messageId: id, name: "hi", botToken: "token" }),
	],
]
const call = (run: (api: Api) => Effect.Effect<unknown, unknown>) =>
	Effect.flatMap(Discord.DiscordApiClient, run)

describe("a refusal by Discord", () => {
	it.effect.each(calls)("of %s says its status and code", ([, run]) =>
		Effect.gen(function* () {
			const { error, recorded } = yield* against(refusal(400), call(run))
			expect(error).toMatchObject({
				_tag: "DiscordApiError",
				status: 400,
				code: 50035,
				message: "Discord API request failed with status 400 (code 50035)",
			})
			expect(recorded).toContain("status 400 (code 50035)")
			expect(recorded).not.toContain(TEXT)
		}),
	)

	it.effect.each(calls)("an unreadable answer to %s says so", ([, run]) =>
		Effect.gen(function* () {
			for (const respond of [
				() => Response.json({ id: { value: TEXT }, guild_id: { value: TEXT } }),
				() => new Response(TEXT),
			]) {
				const { error, recorded } = yield* against(respond, call(run))
				expect(error).toMatchObject({ message: expect.stringMatching(/^Failed to parse Discord/) })
				expect(recorded).not.toContain(TEXT)
			}
		}),
	)

	it.effect.each([
		[400, false, false],
		[401, true, false],
		[403, false, false],
		[429, false, true],
		[503, false, true],
	] as const)("with status %s decides the same", ([status, refused, unavailable]) =>
		Effect.gen(function* () {
			const { error } = yield* against(
				refusal(status),
				call((api) => api.listGuilds("token")),
			)
			const failed = error as Discord.DiscordApiError
			expect([isTokenRefused(failed), isUnavailable(failed)]).toEqual([refused, unavailable])
		}),
	)
})

describe("a chat sync call to Discord that fails", () => {
	const context = (webhookToken?: string): ChatSyncLinkContext => ({
		link: {
			channelLinkId: SyncChannelLinkId.make(crypto.randomUUID()),
			syncConnectionId: SyncConnectionId.make(crypto.randomUUID()),
			organizationId: OrganizationId.make(crypto.randomUUID()),
			provider: "discord",
			externalChannelId: ExternalChannelId.make(id),
			direction: "both",
			settings:
				webhookToken === undefined
					? { webhookPermission: { status: "denied" } }
					: {
							outboundIdentity: {
								strategy: "webhook",
								providers: {
									discord: { kind: "discord.webhook", webhookId: id, webhookToken },
								},
							},
						},
		},
		saveSettings: () => Effect.void,
	})
	const deleteMessage = (link: ChatSyncLinkContext) =>
		Effect.flatMap(makeDiscordClient, (client) =>
			client.deleteMessage(link, { externalMessageId: ExternalMessageId.make(id) }),
		)

	it.live.each([
		[400, false],
		[403, false],
		[503, true],
	] as const)("with status %s keeps its retry decision", ([status, retried]) =>
		Effect.gen(function* () {
			const { error, recorded } = yield* against(refusal(status), deleteMessage(context()))
			expect(error).toMatchObject({
				_tag: "ChatSyncProviderApiError",
				status,
				detail: `discord_api_status_${status}`,
				message: `Discord API request failed with status ${status} (code 50035)`,
			})
			expect(isRetryableSyncFailure(error)).toBe(retried)
			expect(recorded).not.toContain(TEXT)
		}),
	)

	it.effect("without an answer names the failure and is retried", () =>
		Effect.gen(function* () {
			const { error, recorded } = yield* against(() => "offline", deleteMessage(context(TEXT)))
			expect(error).toMatchObject({ message: "Discord did not answer (TransportError)" })
			expect(isRetryableSyncFailure(error)).toBe(true)
			expect(recorded).not.toContain(TEXT)
		}),
	)
})
