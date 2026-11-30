import { HazelAuthApi } from "@hazel/auth/contract"
import { Message } from "@hazel/domain/models"
import * as DomainRpc from "@hazel/domain/rpc"
import { ChannelId, UserId } from "@hazel/schema"
import { Schema } from "effect"
import * as CurrentUser from "../../../packages/domain/src/current-user"
import { LINK_PREVIEW_URL } from "../../web/src/chat/unfurl"
import { isBackendUrl } from "./backend-origin"
import type { FixtureServer } from "./fixture-socket"
import { channelMemberRows, generalMessageRows, notificationRows, orgId, presenceRows } from "./snapshot"

/**
 * The few HTTP calls the app makes outside the sync socket, answered locally: the session check,
 * the sync access token and `/rpc`. Everything else in the app runs as it does against the API.
 */
/** Ada's notifications as changed so far, by id; `fixture-backend.ts` adds the ones it creates. */
export const fixtureNotifications = new Map<string, (typeof notificationRows)[number]>(
	notificationRows.map((row) => [row.id, row]),
)

/** An idle RPC's encoded success value. */
export type Responder = (payload: Record<string, unknown>) => Schema.Json | object

export const makeOfflineFetch = (options: {
	readonly backendUrl: string
	readonly user: CurrentUser.Schema
	readonly onUnknownRpc?: (tag: string) => void
	/** Hears every request, for the debug log. */
	readonly onRequest?: (method: string, path: string) => void
	/** Where writes go: a sent message streams back to the channel's subscribers. */
	readonly server?: FixtureServer
	/** `message.htmlRenderUrl`'s answer, when the fixture shows an HTML render. */
	readonly htmlRenderUrl?: () => { readonly url: string; readonly expiresAt: number }
	/**
	 * Where requests to the link-preview worker go (the network's own `fetch`): its link previews
	 * and tweets are public and carry no credentials, so a fixture message's links unfurl as
	 * they do live. Without it they fail like any other URL outside the backend.
	 */
	readonly unfurls?: typeof fetch
	/** RPC answers by tag over the ones below (a page's fixture, `page-fixture.ts`). */
	readonly rpcs?: Readonly<Record<string, Responder>>
	/** HTTP API answers (encoded JSON) by `GET` path, e.g. `/integrations/resources/<org>/slack/channels`. */
	readonly http?: Readonly<Record<string, () => object>>
}): typeof fetch => {
	const now = Date.now()
	const session: typeof HazelAuthApi.sessions.Session.Type = Schema.decodeSync(
		HazelAuthApi.sessions.Session,
	)({
		sessionId: "offline-session",
		subjectId: options.user.id,
		securityRevision: "1",
		assurance: { method: "oauth", factors: [], authenticatedAt: now },
		issuedAt: now,
		expiresAt: now + 86_400_000,
		absoluteExpiresAt: now + 86_400_000,
		claims: { displayName: `${options.user.firstName ?? ""} ${options.user.lastName ?? ""}`.trim() },
	})
	const encodedSession = Schema.encodeSync(Schema.toCodecJson(HazelAuthApi.sessions.Session))(session)
	const encodedUser = Schema.encodeSync(Schema.toCodecJson(CurrentUser.Schema))(options.user)
	const json = (body: unknown) =>
		new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })

	// Domain RPC success schemas decode without services.
	const rpcs = new Map<string, { readonly successSchema: Schema.Codec<unknown> }>()
	for (const group of Object.values(DomainRpc)) {
		const requests = (group as { requests?: unknown }).requests
		if (requests instanceof Map) for (const [tag, rpc] of requests) rpcs.set(tag, rpc)
	}
	const presence = presenceRows.find((row) => row.userId === options.user.id)
	/** Encoded success values for the RPCs the app calls on its own while idle. */
	const responders = new Map<string, Responder>([
		["user.me", () => encodedUser],
		// Reading a channel drops its notifications and zeroes the member's count, as the backend does.
		[
			"channelMember.clearNotifications",
			(payload) => {
				const channelId = String(payload.channelId)
				const read = notificationRows.filter((row) => row.targetedResourceId === channelId)
				options.server?.write(
					"user",
					options.user.id,
					"notifications",
					[],
					read.map((row) => row.id),
				)
				const member = channelMemberRows.find(
					(row) => row.channelId === channelId && row.userId === options.user.id,
				)
				const transactionId =
					member === undefined
						? undefined
						: options.server?.write("org", orgId, "channel_members", [
								{ ...member, notificationCount: 0 },
							])
				return { transactionId: transactionId ?? `org:${orgId}:1` }
			},
		],
		// The inbox's "Mark as read": the row streams back with its `readAt`.
		[
			"notification.update",
			(payload) => {
				const current = fixtureNotifications.get(String(payload.id))
				if (current === undefined) return { data: null, transactionId: `user:${options.user.id}:1` }
				const next = { ...current, readAt: String(payload.readAt ?? new Date().toISOString()) }
				fixtureNotifications.set(next.id, next)
				const transactionId = options.server?.write("user", options.user.id, "notifications", [next])
				return { data: next, transactionId: transactionId ?? `user:${options.user.id}:1` }
			},
		],
		["userPresenceStatus.heartbeat", () => ({ lastSeenAt: new Date().toISOString() })],
		// A sent message is stored as the fixture stores its own: a full row, with this payload's content.
		[
			"message.create",
			(payload) => {
				const { clientNonce, ...fields } = payload as typeof payload & { clientNonce?: string }
				const row = {
					...generalMessageRows[0],
					...fields,
					id:
						clientNonce === undefined
							? crypto.randomUUID()
							: Message.clientMessageId(
									ChannelId.make(String(payload.channelId)),
									UserId.make(options.user.id),
									clientNonce,
								),
					authorId: options.user.id,
					createdAt: new Date().toISOString(),
					updatedAt: null,
					deletedAt: null,
				}
				const channelId = String(payload.channelId)
				const transactionId =
					options.server?.write("channel", channelId, "messages", [row]) ?? `channel:${channelId}:1`
				return { data: row, transactionId }
			},
		],
		[
			"userPresenceStatus.update",
			(payload) => {
				const expiresAt = payload.statusExpiresAt
				const row = {
					...presence,
					...payload,
					statusExpiresAt:
						expiresAt instanceof Date ? expiresAt.toISOString() : (expiresAt ?? null),
					updatedAt: new Date().toISOString(),
				}
				// Synced back, so the app's status (the account menu) follows a save.
				const transactionId =
					options.server?.write("user", options.user.id, "user_presence_status", [row]) ??
					crypto.randomUUID()
				return { data: row, transactionId }
			},
		],
		[
			"userPresenceStatus.clearStatus",
			() => {
				const row = {
					...presence,
					statusEmoji: null,
					customMessage: null,
					statusExpiresAt: null,
					suppressNotifications: false,
					updatedAt: new Date().toISOString(),
				}
				const transactionId =
					options.server?.write("user", options.user.id, "user_presence_status", [row]) ??
					crypto.randomUUID()
				return { data: row, transactionId }
			},
		],
	])
	const { htmlRenderUrl } = options
	if (htmlRenderUrl !== undefined) responders.set("message.htmlRenderUrl", htmlRenderUrl)
	for (const [tag, respond] of Object.entries(options.rpcs ?? {})) responders.set(tag, respond)

	/**
	 * Any other RPC: the first plausible answer its success schema accepts (nothing, a transaction
	 * id, or the payload echoed back as the stored row), else its typed `InternalServerError`.
	 */
	const answerFromSchema = (tag: string, payload: Record<string, unknown>) => {
		const rpc = rpcs.get(tag)
		if (rpc === undefined) return undefined
		const nowIso = new Date().toISOString()
		const row = {
			id: crypto.randomUUID(),
			createdAt: nowIso,
			updatedAt: nowIso,
			deletedAt: null,
			authorId: options.user.id,
			userId: options.user.id,
			...payload,
		}
		const candidates = [
			null,
			{ transactionId: crypto.randomUUID() },
			{ data: row, transactionId: crypto.randomUUID() },
		]
		const codec = Schema.toCodecJson(rpc.successSchema)
		return candidates.find((candidate) => Schema.decodeUnknownExit(codec)(candidate)._tag === "Success")
	}

	const answerRpc = (line: string): string => {
		// SAFETY: the app's own RPC client writes these request frames.
		const request = JSON.parse(line) as {
			_tag: string
			id: string | number
			tag: string
			payload: unknown
		}
		if (request._tag !== "Request") return ""
		const payload = (
			typeof request.payload === "object" && request.payload !== null ? request.payload : {}
		) as Record<string, unknown>
		const respond = responders.get(request.tag)
		const value = respond === undefined ? answerFromSchema(request.tag, payload) : respond(payload)
		const exit =
			value === undefined
				? {
						_tag: "Failure",
						cause: [
							{
								_tag: "Fail",
								error: { _tag: "InternalServerError", message: "Not available offline" },
							},
						],
					}
				: { _tag: "Success", value }
		if (value === undefined) options.onUnknownRpc?.(request.tag)
		return `${JSON.stringify({ _tag: "Exit", requestId: request.id, exit })}\n`
	}

	const offlineFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const request = new Request(input, init)
		const url = new URL(request.url)
		options.onRequest?.(request.method, url.pathname)
		if (options.unfurls !== undefined && url.origin === new URL(LINK_PREVIEW_URL).origin)
			return options.unfurls(request)
		if (!isBackendUrl(request.url, options.backendUrl)) return new Response(null, { status: 404 })
		switch (url.pathname.replace(/\/$/, "")) {
			case "/auth/getSession":
				return json({ _tag: "Success", value: encodedSession })
			case "/auth/token":
				return json({ token: "offline", expiresIn: 3600 })
			case "/rpc": {
				const body = await request.text()
				const lines = body.split("\n").filter((line) => line.trim() !== "")
				return new Response(lines.map(answerRpc).join(""), {
					headers: { "content-type": "application/ndjson" },
				})
			}
			default: {
				const answer = options.http?.[url.pathname.replace(/\/$/, "")]
				return answer === undefined ? new Response(null, { status: 404 }) : json(answer())
			}
		}
	}
	return offlineFetch
}
