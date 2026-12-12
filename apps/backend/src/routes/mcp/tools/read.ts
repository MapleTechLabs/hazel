/** The tools that read: organizations, channels, messages, search and notifications. */
import type { MessageSearchPayload, MessageSearchResponse } from "@hazel/domain/rpc"
import type { ChannelId, MessageId } from "@hazel/schema"
import { Effect, Option } from "effect"
import { Directory } from "../../../services/directory"
import { callObject } from "../../../worker/objects/calls"
import {
	ListMessagesCall,
	MESSAGES_BY_IDS_MAX,
	MessagesByIdsCall,
} from "../../../worker/objects/channel/api-messages"
import { orgTarget, userTarget } from "../../../worker/objects/kinds"
import { AgentChannelsCall } from "../../../worker/objects/org/agent"
import { AgentNotificationsCall } from "../../../worker/objects/user/agent"
import {
	argChannel,
	argLimit,
	channelInfo,
	decodeOrgId,
	describe,
	forward,
	namesOf,
	obj,
	optMessage,
	present,
	str,
	type Tool,
	toolError,
} from "../shared"

interface ListedChannel {
	readonly id: string
	readonly organization_id: string
	readonly name: string
	readonly type: string
	readonly unread_count: number
	muted?: true
}

interface SearchResult {
	readonly results: ReadonlyArray<unknown>
	note?: string
}

export const listOrganizations: Tool = {
	name: "list_organizations",
	title: "List organizations",
	description: "The organizations (workspaces) the user belongs to.",
	scopes: ["messages:read", "customers:read"],
	readOnly: true,
	inputSchema: obj({}),
	run: Effect.fn("Mcp.listOrganizations")(function* (_args, ctx) {
		const directory = yield* Directory
		const ids = yield* directory.organizationsOf(ctx.user.id)
		const orgs = yield* Effect.forEach(ids, (id) => directory.org(id))
		return {
			organizations: orgs.flatMap((org) =>
				Option.isSome(org) && org.value.deletedAt === null
					? [{ id: org.value.id, name: org.value.name, slug: org.value.slug }]
					: [],
			),
		}
	}),
}

export const listChannels: Tool = {
	name: "list_channels",
	title: "List channels",
	description:
		"Channels and direct messages the user can read, with unread counts. Omit organization_id to list every organization's.",
	scopes: ["messages:read"],
	readOnly: true,
	inputSchema: obj({ organization_id: str("Only this organization's channels") }),
	run: Effect.fn("Mcp.listChannels")(function* (args, ctx) {
		const directory = yield* Directory
		const orgIds =
			args.organization_id === undefined
				? yield* directory.organizationsOf(ctx.user.id)
				: Option.match(decodeOrgId(args.organization_id), {
						onNone: () => [],
						onSome: (id) => [id],
					})
		if (orgIds.length === 0) return yield* toolError("No such organization")
		const lists = yield* Effect.forEach(orgIds, (organizationId) =>
			callObject(AgentChannelsCall, orgTarget(organizationId), { userId: ctx.user.id }).pipe(
				Effect.map((channels) => channels.map((channel) => ({ ...channel, organizationId }))),
				Effect.mapError((error) => toolError(describe(error))),
			),
		)
		return {
			channels: lists.flat().map((channel) => {
				const shown: ListedChannel = {
					id: channel.id,
					organization_id: channel.organizationId,
					name:
						channel.type === "direct" || channel.type === "single"
							? channel.members.join(", ") || channel.name
							: channel.name,
					type: channel.type,
					unread_count: channel.unreadCount,
				}
				if (channel.isMuted) shown.muted = true
				return shown
			}),
		}
	}),
}

export const readMessages: Tool = {
	name: "read_messages",
	title: "Read messages",
	description:
		"A channel's (or thread's) messages, oldest first, newest at the end. Page back with before_message_id (the oldest id you have).",
	scopes: ["messages:read"],
	readOnly: true,
	inputSchema: obj(
		{
			channel_id: str("The channel or thread channel id"),
			limit: { type: "integer", minimum: 1, maximum: 100, description: "How many (default 30)" },
			before_message_id: str("Only messages older than this one"),
		},
		["channel_id"],
	),
	run: Effect.fn("Mcp.readMessages")(function* (args, ctx) {
		const channelId = yield* argChannel(args)
		const before = yield* optMessage(args, "before_message_id")
		const { host } = yield* channelInfo(channelId)
		const page = yield* callObject(ListMessagesCall, host, {
			userId: ctx.user.id,
			channelId,
			startingAfter: before,
			endingBefore: null,
			limit: argLimit(args, 30, 100),
		}).pipe(Effect.mapError((error) => toolError(describe(error))))
		return {
			messages: yield* present([...page.messages].reverse()),
			has_older: page.hasMore,
		}
	}),
}

export const searchMessages: Tool = {
	name: "search_messages",
	title: "Search messages",
	description:
		"Full-text search over messages the user can read, newest first. Omit organization_id to search every organization.",
	scopes: ["messages:read"],
	readOnly: true,
	inputSchema: obj(
		{
			query: str("Words to find (all must appear, prefix match)"),
			organization_id: str("Only this organization"),
			channel_id: str("Only this channel"),
			limit: { type: "integer", minimum: 1, maximum: 50, description: "How many (default 20)" },
		},
		["query"],
	),
	run: Effect.fn("Mcp.searchMessages")(function* (args, ctx) {
		const query = typeof args.query === "string" ? args.query.slice(0, 500) : ""
		const limit = argLimit(args, 20, 50)
		const channelId = args.channel_id === undefined ? undefined : yield* argChannel(args)
		const directory = yield* Directory
		const orgIds =
			channelId !== undefined
				? [(yield* channelInfo(channelId)).organizationId]
				: args.organization_id !== undefined
					? Option.toArray(decodeOrgId(args.organization_id))
					: yield* directory.organizationsOf(ctx.user.id)
		const pages = yield* Effect.forEach(orgIds, (organizationId) => {
			const search: MessageSearchPayload =
				channelId === undefined
					? { organizationId, query, limit }
					: { organizationId, query, limit, channelId }
			return forward<MessageSearchResponse>(orgTarget(organizationId), "message.search", search)
		})
		const hits = pages
			.flatMap((page) => page.results)
			.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
			.slice(0, limit)
		const names = yield* namesOf(hits.map((hit) => hit.authorId))
		const found: SearchResult = {
			results: hits.map((hit) => ({
				message_id: hit.messageId,
				channel_id: hit.channelId,
				author: { id: hit.authorId, name: names.get(hit.authorId) ?? "Unknown" },
				created_at: hit.createdAt.toISOString(),
				snippet: hit.snippet,
			})),
		}
		if (pages.some((page) => page.indexing))
			found.note = "Search is still indexing; results may be incomplete"
		return found
	}),
}

export const listNotifications: Tool = {
	name: "list_notifications",
	title: "List notifications",
	description:
		"The user's notifications (mentions, replies, direct messages), newest first, with each message's content.",
	scopes: ["messages:read"],
	readOnly: true,
	inputSchema: obj({
		unread_only: { type: "boolean", description: "Only unread ones (default true)" },
		limit: { type: "integer", minimum: 1, maximum: 50, description: "How many (default 20)" },
	}),
	run: Effect.fn("Mcp.listNotifications")(function* (args, ctx) {
		const notifications = yield* callObject(AgentNotificationsCall, userTarget(ctx.user.id), {
			unreadOnly: args.unread_only !== false,
			limit: argLimit(args, 20, 50),
		}).pipe(Effect.mapError((error) => toolError(describe(error))))
		// The messages, one call per channel.
		const byChannel = new Map<ChannelId, Array<MessageId>>()
		for (const n of notifications) {
			if (n.channelId === null || n.messageId === null) continue
			const ids = byChannel.get(n.channelId) ?? []
			if (ids.length < MESSAGES_BY_IDS_MAX) ids.push(n.messageId)
			byChannel.set(n.channelId, ids)
		}
		const fetched = yield* Effect.forEach([...byChannel], ([channelId, ids]) =>
			channelInfo(channelId).pipe(
				Effect.flatMap(({ host }) =>
					callObject(MessagesByIdsCall, host, { userId: ctx.user.id, ids }),
				),
				// A channel the user lost access to, or a deleted one: its notifications show without content.
				Effect.orElseSucceed(() => []),
			),
		)
		const messages = new Map(
			(yield* present(fetched.flat())).map((message) => [message.id, message] as const),
		)
		return {
			notifications: notifications.map((n) => ({
				reason: n.reason,
				read: n.read,
				created_at: n.createdAt.toISOString(),
				channel_id: n.channelId,
				message: n.messageId === null ? null : (messages.get(n.messageId) ?? { id: n.messageId }),
			})),
		}
	}),
}
