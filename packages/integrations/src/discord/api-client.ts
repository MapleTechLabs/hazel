import { FetchHttpClient, HttpBody, HttpClient, HttpClientRequest } from "effect/http"
import { Context, Duration, Effect, Layer, Option, Result, Schema, Stream } from "effect"

export const DiscordAccountInfo = Schema.Struct({
	externalAccountId: Schema.String,
	externalAccountName: Schema.String,
})

export type DiscordAccountInfo = typeof DiscordAccountInfo.Type

export const DiscordGuild = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	icon: Schema.NullOr(Schema.String),
	owner: Schema.Boolean,
	/** The account may manage the guild: what Discord asks of who adds a bot to it. */
	canManage: Schema.Boolean,
})

export type DiscordGuild = typeof DiscordGuild.Type

export const DiscordGuildChannel = Schema.Struct({
	id: Schema.String,
	guildId: Schema.String,
	name: Schema.String,
	type: Schema.Number,
	parentId: Schema.NullOr(Schema.String),
})

export type DiscordGuildChannel = typeof DiscordGuildChannel.Type

const DiscordUserApiResponse = Schema.Struct({
	id: Schema.String,
	username: Schema.String,
	global_name: Schema.optional(Schema.NullOr(Schema.String)),
	discriminator: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("0"))),
})

const DiscordGuildApiResponse = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	icon: Schema.optional(Schema.NullOr(Schema.String)),
	owner: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
	/** The account's permissions in the guild: a bit set, as a decimal string. */
	permissions: Schema.BigIntFromString.pipe(Schema.withDecodingDefaultKey(Effect.succeed("0"))),
})

/** Discord's `ADMINISTRATOR` and `MANAGE_GUILD` permissions; either lets an account manage a guild. */
const MANAGE_PERMISSIONS = 0x8n | 0x20n

const DiscordWebhookCreateResponse = Schema.Struct({
	id: Schema.String,
	token: Schema.String,
})

const DiscordGuildChannelApiResponse = Schema.Struct({
	id: Schema.String,
	guild_id: Schema.String,
	name: Schema.String,
	type: Schema.Number,
	parent_id: Schema.optional(Schema.NullOr(Schema.String)),
})

/** `GET /channels/{id}`: only what says which guild the channel is in (a DM has none). */
const DiscordChannelGuildApiResponse = Schema.Struct({
	guild_id: Schema.optional(Schema.NullOr(Schema.String)),
})

const DiscordMessageCreateResponse = Schema.Struct({
	id: Schema.String,
})

const OptionalNullableString = Schema.optional(Schema.NullOr(Schema.String))

const DiscordMessageUser = Schema.Struct({
	id: Schema.String,
	username: Schema.optional(Schema.String),
	global_name: OptionalNullableString,
	discriminator: Schema.optional(Schema.String),
	avatar: OptionalNullableString,
	bot: Schema.optional(Schema.Boolean),
})

/** A message as `GET /channels/:id/messages` answers it: only what chat sync reads. */
export const DiscordChannelMessage = Schema.Struct({
	id: Schema.String,
	channel_id: Schema.String,
	/** 0: default, 19: reply; the rest are system messages (joins, pins, boosts). */
	type: Schema.Number,
	content: Schema.String,
	/** ISO 8601. */
	timestamp: Schema.String,
	author: DiscordMessageUser,
	webhook_id: Schema.optional(Schema.String),
	attachments: Schema.optional(
		Schema.Array(
			Schema.Struct({
				id: Schema.String,
				filename: Schema.String,
				size: Schema.optional(Schema.Number),
				url: Schema.String,
			}),
		),
	),
	mentions: Schema.optional(Schema.Array(DiscordMessageUser)),
	message_reference: Schema.optional(
		Schema.Struct({
			message_id: Schema.optional(Schema.String),
			channel_id: Schema.optional(Schema.String),
		}),
	),
})

export type DiscordChannelMessage = typeof DiscordChannelMessage.Type

const DiscordRefreshUrlsResponse = Schema.Struct({
	refreshed_urls: Schema.Array(Schema.Struct({ original: Schema.String, refreshed: Schema.String })),
})

const DiscordErrorApiResponse = Schema.Struct({
	message: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("Unknown Discord error"))),
	code: Schema.optional(Schema.Number),
})

export class DiscordApiError extends Schema.TaggedError<DiscordApiError>()("DiscordApiError", {
	message: Schema.String,
	status: Schema.optional(Schema.Number),
	/** Discord's JSON error code (e.g. 160004), when the body had one. */
	code: Schema.optional(Schema.Number),
	cause: Schema.optional(Schema.Unknown),
}) {}

/** "A thread has already been created for this message". */
export const DISCORD_THREAD_ALREADY_CREATED = 160004

const DISCORD_API_BASE_URL = "https://discord.com/api/v10"
const DEFAULT_TIMEOUT = Duration.seconds(30)
const DOWNLOAD_TIMEOUT = Duration.seconds(60)

const parseDiscordErrorMessage = (status: number, message: string): string => {
	if (status === 401 || status === 403) {
		return "Discord authentication failed"
	}
	if (status === 429) {
		return "Discord rate limit exceeded"
	}
	if (status >= 500) {
		return "Discord service is temporarily unavailable"
	}
	return message
}

/** A refusal without Discord's words. */
const describeStatus = (status: number, body: typeof DiscordErrorApiResponse.Type): string =>
	`Discord API request failed with status ${status}` +
	(body.code === undefined ? "" : ` (code ${body.code})`)

const channelTypeIsMessageCapable = (type: number): boolean =>
	type === 0 || type === 5 || type === 10 || type === 11 || type === 12

interface WebhookAddress {
	webhookId: string
	webhookToken: string
	/** A thread of the webhook's channel. */
	threadId?: string
}

export class DiscordApiClient extends Context.Service<DiscordApiClient>()("DiscordApiClient", {
	make: Effect.gen(function* () {
		const httpClient = yield* HttpClient.HttpClient

		const makeBearerClient = (token: string) =>
			httpClient.pipe(
				HttpClient.mapRequest(
					HttpClientRequest.setHeaders({
						Authorization: `Bearer ${token}`,
						Accept: "application/json",
					}),
				),
			)

		const makeBotClient = (botToken: string) =>
			httpClient.pipe(
				HttpClient.mapRequest(
					HttpClientRequest.setHeaders({
						Authorization: `Bot ${botToken}`,
						Accept: "application/json",
					}),
				),
			)

		const handleApiError = Effect.fn("DiscordApiClient.handleApiError")(function* (
			response: {
				status: number
				json: Effect.Effect<unknown, unknown, never>
			},
			describe: (status: number, body: typeof DiscordErrorApiResponse.Type) => string = (
				status,
				body,
			) => parseDiscordErrorMessage(status, body.message),
		) {
			const bodyResult = yield* response.json.pipe(Effect.result)
			const decoded = Result.isSuccess(bodyResult)
				? Schema.decodeUnknownOption(DiscordErrorApiResponse)(bodyResult.success)
				: Option.none()
			const message = Option.match(decoded, {
				onNone: () => `Discord API request failed with status ${response.status}`,
				onSome: (body) => describe(response.status, body),
			})
			const code = Option.getOrUndefined(
				Option.flatMap(decoded, (body) => Option.fromNullishOr(body.code)),
			)

			return yield* Effect.fail(
				new DiscordApiError({
					message,
					status: response.status,
					...(code === undefined ? {} : { code }),
				}),
			)
		})

		const getAccountInfo = Effect.fn("DiscordApiClient.getAccountInfo")(function* (accessToken: string) {
			const response = yield* makeBearerClient(accessToken)
				.get(`${DISCORD_API_BASE_URL}/users/@me`)
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}

			const body = yield* response.json.pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(DiscordUserApiResponse)),
				Effect.mapError(
					(cause) =>
						new DiscordApiError({
							message: "Failed to parse Discord account info response",
							cause,
						}),
				),
			)

			const displayName =
				body.global_name ??
				(body.discriminator === "0" ? body.username : `${body.username}#${body.discriminator}`)

			return {
				externalAccountId: body.id,
				externalAccountName: displayName,
			} satisfies DiscordAccountInfo
		})

		/**
		 * Discord allows about one of these a second per account. A failure says its status and
		 * Discord's numeric code, and nothing of the answer.
		 */
		const listGuilds = Effect.fn("DiscordApiClient.listGuilds")(function* (accessToken: string) {
			const response = yield* makeBearerClient(accessToken)
				.get(`${DISCORD_API_BASE_URL}/users/@me/guilds`)
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response, describeStatus)
			}

			const body = yield* response.json.pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(DiscordGuildApiResponse))),
				Effect.mapError(
					() => new DiscordApiError({ message: "Failed to parse Discord guilds response" }),
				),
			)

			return body.map((guild): DiscordGuild => ({
				id: guild.id,
				name: guild.name,
				icon: guild.icon ?? null,
				owner: guild.owner,
				canManage: guild.owner || (guild.permissions & MANAGE_PERMISSIONS) !== 0n,
			}))
		})

		const listGuildChannels = Effect.fn("DiscordApiClient.listGuildChannels")(function* (
			guildId: string,
			botToken: string,
		) {
			const response = yield* makeBotClient(botToken)
				.get(`${DISCORD_API_BASE_URL}/guilds/${guildId}/channels`)
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}

			const body = yield* response.json.pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(DiscordGuildChannelApiResponse))),
				Effect.mapError(
					(cause) =>
						new DiscordApiError({
							message: "Failed to parse Discord channels response",
							cause,
						}),
				),
			)

			return body
				.filter((channel) => channelTypeIsMessageCapable(channel.type))
				.map((channel): DiscordGuildChannel => ({
					id: channel.id,
					guildId: channel.guild_id,
					name: channel.name,
					type: channel.type,
					parentId: channel.parent_id ?? null,
				}))
		})

		/** The guild a channel is in (`null` for a DM): one channel, not the guild's whole list. */
		const getChannelGuildId = Effect.fn("DiscordApiClient.getChannelGuildId")(function* (
			channelId: string,
			botToken: string,
		) {
			const response = yield* makeBotClient(botToken)
				.get(`${DISCORD_API_BASE_URL}/channels/${channelId}`)
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}

			const body = yield* response.json.pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(DiscordChannelGuildApiResponse)),
				Effect.mapError(
					(cause) =>
						new DiscordApiError({
							message: "Failed to parse Discord channel response",
							cause,
						}),
				),
			)
			return body.guild_id ?? null
		})

		/** A channel's messages, newest first: at most `limit` (1-100), all older than `before`. */
		const listMessages = Effect.fn("DiscordApiClient.listMessages")(function* (params: {
			channelId: string
			before?: string
			limit: number
			botToken: string
		}) {
			const query = new URLSearchParams({ limit: String(Math.max(1, Math.min(100, params.limit))) })
			if (params.before !== undefined) query.set("before", params.before)
			const response = yield* makeBotClient(params.botToken)
				.get(`${DISCORD_API_BASE_URL}/channels/${params.channelId}/messages?${query.toString()}`)
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}

			return yield* response.json.pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(DiscordChannelMessage))),
				Effect.mapError(
					(cause) =>
						new DiscordApiError({
							message: "Failed to parse Discord messages response",
							cause,
						}),
				),
			)
		})

		/**
		 * Fresh signed links for attachment URLs: Discord's CDN links (`?ex=&is=&hm=`) stop working
		 * about a day after they are handed out. Answers `original -> refreshed`; a URL Discord no
		 * longer serves (its message was deleted) is missing from the map.
		 */
		const refreshAttachmentUrls = Effect.fn("DiscordApiClient.refreshAttachmentUrls")(function* (params: {
			urls: ReadonlyArray<string>
			botToken: string
		}) {
			const response = yield* makeBotClient(params.botToken)
				.post(`${DISCORD_API_BASE_URL}/attachments/refresh-urls`, {
					body: HttpBody.text(JSON.stringify({ attachment_urls: params.urls }), "application/json"),
					headers: { "Content-Type": "application/json" },
				})
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}

			const body = yield* response.json.pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(DiscordRefreshUrlsResponse)),
				Effect.mapError(
					(cause) =>
						new DiscordApiError({
							message: "Failed to parse Discord refresh-urls response",
							cause,
						}),
				),
			)
			return new Map(body.refreshed_urls.map((entry) => [entry.original, entry.refreshed] as const))
		})

		/**
		 * The bytes at a Discord CDN URL (no auth: the link's signature is the credential), at most
		 * `maxBytes`. Fails with the CDN's status (403/404 once the link expired).
		 */
		const downloadAttachment = Effect.fn("DiscordApiClient.downloadAttachment")(
			function* (params: { url: string; maxBytes: number }) {
				const tooLarge = () =>
					new DiscordApiError({
						message: `Attachment is larger than ${params.maxBytes} bytes`,
						status: 413,
					})
				const response = yield* httpClient.get(params.url)
				if (response.status >= 400) {
					return yield* new DiscordApiError({
						message: `Discord CDN answered ${response.status}`,
						status: response.status,
					})
				}
				const declared = Number(response.headers["content-length"] ?? Number.NaN)
				if (Number.isFinite(declared) && declared > params.maxBytes) {
					return yield* tooLarge()
				}
				// Read in chunks and stop past `maxBytes`: a missing or wrong length never buffers more.
				const chunks = yield* Stream.runFoldEffect(
					response.stream,
					() => ({ parts: [] as Array<Uint8Array>, size: 0 }),
					(acc, chunk) => {
						const size = acc.size + chunk.byteLength
						if (size > params.maxBytes) return Effect.fail(tooLarge())
						acc.parts.push(chunk)
						return Effect.succeed({ parts: acc.parts, size })
					},
				)
				const bytes = new Uint8Array(chunks.size)
				let offset = 0
				for (const part of chunks.parts) {
					bytes.set(part, offset)
					offset += part.byteLength
				}
				return {
					bytes,
					contentType: response.headers["content-type"] ?? "application/octet-stream",
				}
			},
			// The whole download, body included, is bounded.
			Effect.timeout(DOWNLOAD_TIMEOUT),
			Effect.scoped,
			Effect.mapError((error) =>
				error instanceof DiscordApiError
					? error
					: new DiscordApiError({
							message: "Failed to download the Discord attachment",
							cause: error,
						}),
			),
		)

		const createMessage = Effect.fn("DiscordApiClient.createMessage")(function* (params: {
			channelId: string
			content: string
			botToken: string
			replyToMessageId?: string
		}) {
			const payload: {
				content: string
				message_reference?: {
					message_id: string
				}
			} = {
				content: params.content,
			}

			if (params.replyToMessageId) {
				payload.message_reference = {
					message_id: params.replyToMessageId,
				}
			}

			const requestBody = HttpBody.text(JSON.stringify(payload), "application/json")
			const response = yield* makeBotClient(params.botToken)
				.post(`${DISCORD_API_BASE_URL}/channels/${params.channelId}/messages`, {
					body: requestBody,
					headers: {
						"Content-Type": "application/json",
					},
				})
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}

			const body = yield* response.json.pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(DiscordMessageCreateResponse)),
				Effect.mapError(
					(cause) =>
						new DiscordApiError({
							message: "Failed to parse Discord create message response",
							cause,
						}),
				),
			)

			return body.id
		})

		const createWebhook = Effect.fn("DiscordApiClient.createWebhook")(function* (params: {
			channelId: string
			botToken: string
		}) {
			const response = yield* makeBotClient(params.botToken)
				.post(`${DISCORD_API_BASE_URL}/channels/${params.channelId}/webhooks`, {
					body: HttpBody.text(
						JSON.stringify({
							name: "Hazel Sync",
						}),
						"application/json",
					),
					headers: {
						"Content-Type": "application/json",
					},
				})
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}

			const body = yield* response.json.pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(DiscordWebhookCreateResponse)),
				Effect.mapError(
					() =>
						new DiscordApiError({
							message: "Failed to parse Discord create webhook response",
						}),
				),
			)

			return {
				webhookId: body.id,
				webhookToken: body.token,
			}
		})

		/** A request on a webhook's own URL, traced by its method and status. */
		const executeWebhookRequest = (request: HttpClientRequest.HttpClientRequest) =>
			httpClient.execute(request).pipe(
				Effect.scoped,
				Effect.timeout(DEFAULT_TIMEOUT),
				Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
				Effect.catchTag("HttpClientError", (error) =>
					Effect.fail(
						new DiscordApiError({
							message: `Discord webhook request failed (${error.reason._tag})`,
						}),
					),
				),
				Effect.tap((response) =>
					Effect.annotateCurrentSpan({ "http.response.status_code": response.status }),
				),
				Effect.flatMap((response) =>
					response.status >= 400 ? handleApiError(response) : Effect.succeed(response),
				),
				Effect.withSpan("Discord.webhook", {
					kind: "client",
					attributes: {
						"peer.service": "discord",
						"server.address": "discord.com",
						"http.request.method": request.method,
					},
				}),
			)

		/** `rest` of a webhook's URL, aimed at a thread of its channel when `threadId` is given. */
		const webhookUrl = (webhook: WebhookAddress, rest: string) => {
			const url = `${DISCORD_API_BASE_URL}/webhooks/${webhook.webhookId}/${webhook.webhookToken}${rest}`
			if (webhook.threadId === undefined) return url
			return `${url}${url.includes("?") ? "&" : "?"}thread_id=${encodeURIComponent(webhook.threadId)}`
		}

		const executeWebhookMessage = Effect.fn("DiscordApiClient.executeWebhookMessage")(function* (
			params: WebhookAddress & {
				content: string
				replyToExternalMessageId?: string
				username?: string
				avatarUrl?: string
			},
		) {
			const payload: {
				content: string
				username?: string
				avatar_url?: string
				message_reference?: {
					message_id: string
				}
			} = {
				content: params.content,
			}
			if (params.username) {
				payload.username = params.username
			}
			if (params.avatarUrl) {
				payload.avatar_url = params.avatarUrl
			}
			if (params.replyToExternalMessageId) {
				payload.message_reference = {
					message_id: params.replyToExternalMessageId,
				}
			}

			const response = yield* executeWebhookRequest(
				HttpClientRequest.post(webhookUrl(params, "?wait=true"), {
					body: HttpBody.text(JSON.stringify(payload), "application/json"),
				}),
			)

			const body = yield* response.json.pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(DiscordMessageCreateResponse)),
				Effect.mapError(
					() =>
						new DiscordApiError({
							message: "Failed to parse Discord execute webhook message response",
						}),
				),
			)

			return body.id
		})

		const updateWebhookMessage = Effect.fn("DiscordApiClient.updateWebhookMessage")(function* (
			params: WebhookAddress & {
				webhookMessageId: string
				content: string
			},
		) {
			yield* executeWebhookRequest(
				HttpClientRequest.patch(webhookUrl(params, `/messages/${params.webhookMessageId}`), {
					body: HttpBody.text(JSON.stringify({ content: params.content }), "application/json"),
				}),
			)
		})

		const deleteWebhookMessage = Effect.fn("DiscordApiClient.deleteWebhookMessage")(function* (
			params: WebhookAddress & {
				webhookMessageId: string
			},
		) {
			yield* executeWebhookRequest(
				HttpClientRequest.delete(webhookUrl(params, `/messages/${params.webhookMessageId}`)),
			)
		})

		const updateMessage = Effect.fn("DiscordApiClient.updateMessage")(function* (params: {
			channelId: string
			messageId: string
			content: string
			botToken: string
		}) {
			const requestBody = HttpBody.text(JSON.stringify({ content: params.content }), "application/json")
			const response = yield* makeBotClient(params.botToken)
				.patch(`${DISCORD_API_BASE_URL}/channels/${params.channelId}/messages/${params.messageId}`, {
					body: requestBody,
					headers: {
						"Content-Type": "application/json",
					},
				})
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}
		})

		const deleteMessage = Effect.fn("DiscordApiClient.deleteMessage")(function* (params: {
			channelId: string
			messageId: string
			botToken: string
		}) {
			const response = yield* makeBotClient(params.botToken)
				.del(`${DISCORD_API_BASE_URL}/channels/${params.channelId}/messages/${params.messageId}`)
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}
		})

		const addReaction = Effect.fn("DiscordApiClient.addReaction")(function* (params: {
			channelId: string
			messageId: string
			emoji: string
			botToken: string
		}) {
			const encodedEmoji = encodeURIComponent(params.emoji)
			const response = yield* makeBotClient(params.botToken)
				.put(
					`${DISCORD_API_BASE_URL}/channels/${params.channelId}/messages/${params.messageId}/reactions/${encodedEmoji}/@me`,
				)
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}
		})

		const removeReaction = Effect.fn("DiscordApiClient.removeReaction")(function* (params: {
			channelId: string
			messageId: string
			emoji: string
			botToken: string
		}) {
			const encodedEmoji = encodeURIComponent(params.emoji)
			const response = yield* makeBotClient(params.botToken)
				.del(
					`${DISCORD_API_BASE_URL}/channels/${params.channelId}/messages/${params.messageId}/reactions/${encodedEmoji}/@me`,
				)
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}
		})

		const createThread = Effect.fn("DiscordApiClient.createThread")(function* (params: {
			channelId: string
			messageId: string
			name: string
			botToken: string
		}) {
			const requestBody = HttpBody.text(
				JSON.stringify({
					name: params.name,
					auto_archive_duration: 1440,
				}),
				"application/json",
			)
			const response = yield* makeBotClient(params.botToken)
				.post(
					`${DISCORD_API_BASE_URL}/channels/${params.channelId}/messages/${params.messageId}/threads`,
					{
						body: requestBody,
						headers: {
							"Content-Type": "application/json",
						},
					},
				)
				.pipe(Effect.scoped, Effect.timeout(DEFAULT_TIMEOUT))

			if (response.status >= 400) {
				return yield* handleApiError(response)
			}

			const body = yield* response.json.pipe(
				Effect.flatMap(Schema.decodeUnknownEffect(DiscordMessageCreateResponse)),
				Effect.mapError(
					(cause) =>
						new DiscordApiError({
							message: "Failed to parse Discord create thread response",
							cause,
						}),
				),
			)

			return body.id
		})

		return {
			getAccountInfo,
			listGuilds,
			listGuildChannels,
			getChannelGuildId,
			listMessages,
			createMessage,
			updateMessage,
			deleteMessage,
			createWebhook,
			executeWebhookMessage,
			updateWebhookMessage,
			deleteWebhookMessage,
			addReaction,
			removeReaction,
			createThread,
			refreshAttachmentUrls,
			downloadAttachment,
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(FetchHttpClient.layer))
}
