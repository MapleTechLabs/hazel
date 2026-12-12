/**
 * What a message's push says (`../user/push.ts`), worked out by the channel's `OrgObject`, which
 * knows the channel names, the org slug and the members' names (its `users` projection):
 *
 * - title: `Ada Lovelace · #general`; a 1:1 DM just `Ada Lovelace`; a group DM
 *   `Ada Lovelace · <its name>`; a thread `Ada Lovelace · thread in #general`.
 * - body: the message as plain text (mentions as `@Name`), at most `PUSH_BODY_MAX` characters;
 *   `Sent an attachment` for a message with only attachments.
 * - path: `/<orgSlug>/chat/<channelId>` (a thread is a channel with its own route).
 * - sender: the author's id, name and picture, and conversation: the channel's name when it is a
 *   group (`pushConversation`). An iOS notification service extension can show the push as a
 *   message from them, their picture in place of the app's icon.
 */
import { Database, SQLite, schema } from "@hazel/db"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Effect, Match, Option } from "effect"
import type { PushContent } from "../user/push"

export const PUSH_BODY_MAX = 180

/**
 * The longest avatar URL a push carries: APNs refuses a payload over 4 KB outright (the push is
 * lost), and a URL's length is not otherwise bounded. A longer one leaves the push without a picture.
 */
export const PUSH_AVATAR_URL_MAX = 1024

export const pushAvatarUrl = (url: string | null | undefined) =>
	url && url.length <= PUSH_AVATAR_URL_MAX ? url : undefined

/** Mentioned users whose names are looked up (Durable Object SQLite binds at most 100 parameters). */
const MAX_NAMED_USERS = 50

type ChannelType = schema.Channel["type"]

interface ChannelInfo {
	readonly type: ChannelType
	readonly name: string
}

export const displayNameOf = (user: { readonly firstName: string; readonly lastName: string } | undefined) =>
	user === undefined ? "Someone" : `${user.firstName} ${user.lastName}`.trim() || "Someone"

const isConversation = (type: ChannelType) => type === "public" || type === "private"

export const pushTitle = (author: string, channel: ChannelInfo, parent: ChannelInfo | undefined): string =>
	Match.value(channel.type).pipe(
		Match.when("single", () => author),
		Match.when("direct", () => (channel.name.trim() === "" ? author : `${author} · ${channel.name}`)),
		Match.when("thread", () =>
			parent !== undefined && isConversation(parent.type)
				? `${author} · thread in #${parent.name}`
				: `${author} · thread`,
		),
		Match.whenOr("public", "private", () => `${author} · #${channel.name}`),
		Match.exhaustive,
	)

/**
 * Message markup as plain text: mentions named (a group by its handle), markdown markers and line
 * breaks dropped.
 */
export const plainTextOf = (
	content: string,
	names: ReadonlyMap<string, string>,
	groupHandles: ReadonlyMap<string, string> = new Map(),
): string =>
	content
		.replace(/@\[userId:([^\]]+)\]/g, (_, id: string) => `@${names.get(id) ?? "someone"}`)
		.replace(/@\[group:([^\]]+)\]/g, (_, id: string) => `@${groupHandles.get(id) ?? "group"}`)
		.replace(/@\[directive:([^\]]+)\]/g, "@$1")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/```[a-z0-9-]*/gi, "")
		.replace(/`/g, "")
		.replace(/\*\*|__|~~|\|\|/g, "")
		.replace(/^\s*(>|#{1,6})\s?/gm, "")
		.replace(/\s+/g, " ")
		.trim()

/** At most `max` code points, so an emoji or a surrogate pair is never cut in half. */
const truncate = (text: string, max: number) => {
	const points = Array.from(text)
	return points.length <= max
		? text
		: `${points
				.slice(0, max - 1)
				.join("")
				.trimEnd()}…`
}

/**
 * The conversation a push's message is in, as the phone names a group: `#general`, `thread in
 * #general`, a named group DM. A 1:1 DM (or an unnamed group) has none: it is from the sender.
 */
export const pushConversation = (channel: ChannelInfo, parent: ChannelInfo | undefined): string | undefined =>
	Match.value(channel.type).pipe(
		Match.when("single", () => undefined),
		Match.when("direct", () => (channel.name.trim() === "" ? undefined : channel.name)),
		Match.when("thread", () =>
			parent !== undefined && isConversation(parent.type) ? `thread in #${parent.name}` : "thread",
		),
		Match.whenOr("public", "private", () => `#${channel.name}`),
		Match.exhaustive,
	)

export const pushBody = (
	content: string,
	attachmentCount: number,
	names: ReadonlyMap<string, string>,
	groupHandles: ReadonlyMap<string, string> = new Map(),
) => {
	const text = plainTextOf(content, names, groupHandles)
	if (text !== "") return truncate(text, PUSH_BODY_MAX)
	return attachmentCount > 0 ? "Sent an attachment" : "Sent a message"
}

export const pushPath = (orgSlug: string | null, channelId: ChannelId) =>
	orgSlug === null || orgSlug === "" ? undefined : `/${orgSlug}/chat/${channelId}`

/** The push for a message in `channelId` (a channel of this org), from what the org holds. */
export const loadPushContent = Effect.fn("OrgObject.pushContent")(function* (input: {
	readonly organizationId: OrganizationId
	readonly channelId: ChannelId
	readonly authorId: UserId
	readonly mentionedUserIds: ReadonlyArray<UserId>
	/** The mentioned groups' handles, by id. */
	readonly groupHandles?: ReadonlyMap<string, string> | undefined
	readonly content: string
	readonly attachmentCount: number
}) {
	const db = yield* Database.Database
	const channel = yield* db.first(
		SQLite.from(schema.channelsTable)
			.select("type", "name", "parentChannelId")
			.where(($) => [$.id.eq(input.channelId)])
			.limit(1),
	)
	if (Option.isNone(channel)) return undefined
	const parentChannelId = channel.value.parentChannelId
	const parent =
		parentChannelId === null
			? Option.none()
			: yield* db.first(
					SQLite.from(schema.channelsTable)
						.select("type", "name")
						.where(($) => [$.id.eq(parentChannelId)])
						.limit(1),
				)
	const organization = yield* db.first(
		SQLite.from(schema.organizationsTable)
			.select("slug")
			.where(($) => [$.id.eq(input.organizationId)])
			.limit(1),
	)
	const userIds = [...new Set([input.authorId, ...input.mentionedUserIds])].slice(0, MAX_NAMED_USERS)
	const users = yield* db.run(
		SQLite.from(schema.usersTable)
			.select("id", "firstName", "lastName", "avatarUrl")
			.where(($) => [$.id.in_(...userIds)]),
	)
	const byId = new Map(users.map((user) => [user.id as string, user]))
	const names = new Map(users.map((user) => [user.id as string, displayNameOf(user)]))
	const author = byId.get(input.authorId)
	const authorName = displayNameOf(author)
	return {
		title: pushTitle(authorName, channel.value, Option.getOrUndefined(parent)),
		body: pushBody(input.content, input.attachmentCount, names, input.groupHandles),
		sender: { id: input.authorId, name: authorName, avatarUrl: pushAvatarUrl(author?.avatarUrl) },
		conversation: pushConversation(channel.value, Option.getOrUndefined(parent)),
		...Option.match(
			Option.flatMap(organization, (row) => Option.fromNullishOr(pushPath(row.slug, input.channelId))),
			{ onNone: () => ({}), onSome: (path) => ({ path }) },
		),
	} satisfies PushContent
})
