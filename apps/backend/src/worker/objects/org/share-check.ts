/**
 * Totals about ended shares in a guest organization, reported once: how many there are, their
 * entries in the search index, and those of a conversation mounted before, whose channel has a
 * reader (`share.remounted`). It changes and removes nothing.
 *
 * How it runs, keeps its position and reports: `./one-time-count.ts`.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { ConnectConversationChannelId, type ChannelId } from "@hazel/schema"
import { Effect, Option, Schema } from "effect"
import { searchAvailable } from "./message-search"
import { makeOneTimeCount } from "./one-time-count"

/** Raise it to have every object report the totals it kept once more. */
const REPORT = 1

/** Ended shares a step takes, at most. */
export const SHARES_PER_STEP = 200
/** Index entries a step counts, about: it stops at the first share that reaches it. */
export const MESSAGES_PER_STEP = 50_000

const Progress = Schema.fromJsonString(
	Schema.Struct({
		/** The last share taken: they go by id. */
		after: Schema.NullOr(ConnectConversationChannelId),
		/** The share a step ended in: its messages up to `until` (epoch ms) are counted, `kept` of them. */
		within: Schema.NullOr(ConnectConversationChannelId),
		until: Schema.NullOr(Schema.Finite),
		kept: Schema.Finite,
		steps: Schema.Finite,
		/** Starts of the next step so far. */
		attempts: Schema.Finite,
		ended: Schema.Finite,
		indexed: Schema.Finite,
		messages: Schema.Finite,
		remounted: Schema.Finite,
		remountedIndexed: Schema.Finite,
		/** Taken while the object had no search index: their entries are not looked at, which is not none. */
		withoutIndex: Schema.Finite,
	}),
)
type Progress = typeof Progress.Type

const START: Progress = {
	after: null,
	within: null,
	until: null,
	kept: 0,
	steps: 0,
	attempts: 0,
	ended: 0,
	indexed: 0,
	messages: 0,
	remounted: 0,
	remountedIndexed: 0,
	withoutIndex: 0,
}

/** The next ended shares mounted here, by id. */
const endedShares = Effect.fnUntraced(function* (after: ConnectConversationChannelId | null) {
	const db = yield* Database.Database
	return yield* db.run(
		SQLite.from(schema.connectConversationChannelsTable, "m")
			.innerJoin(schema.channelsTable, "c", (m, c) => c.id.eq(m.channelId))
			.select(($) => ({
				id: $.id,
				conversationId: $.conversationId,
				channelId: $.channelId,
				createdAt: $.createdAt,
				updatedAt: $.updatedAt,
				deletedAt: $.deletedAt,
				channelDeletedAt: $.c.deletedAt,
			}))
			.where(($) => [
				$.role.eq("guest"),
				SQLite.or($.isActive.eq(false), $.deletedAt.isNotNull()),
				after === null ? undefined : $.id.gt(after),
			])
			.orderBy(($) => [[$.id, "asc"]])
			.limit(SHARES_PER_STEP),
	)
})
type EndedShare = Effect.Success<ReturnType<typeof endedShares>>[number]

/** The channel's index entries after `from` and not after `end`, up to about `limit` of them. */
const countMessages = Effect.fnUntraced(function* (
	channelId: ChannelId,
	from: number | null,
	end: number,
	limit: number,
) {
	const db = yield* Database.Database
	const last = yield* db.first(
		SQLite.from(schema.messageSearchTable)
			.select("createdAt")
			.where(($) => [
				$.channelId.eq(channelId),
				from === null ? undefined : $.createdAt.gt(from),
				$.createdAt.lte(end),
			])
			.orderBy(["createdAt", "asc"])
			.limit(1)
			.offset(limit - 1),
	)
	// All entries of one time are taken together, so none is counted twice or left out.
	const until = Option.match(last, { onNone: () => null, onSome: (row) => row.createdAt })
	const counted = yield* db.first(
		SQLite.from(schema.messageSearchTable)
			.select(() => ({ messages: SQLite.count() }))
			.where(($) => [
				$.channelId.eq(channelId),
				from === null ? undefined : $.createdAt.gt(from),
				$.createdAt.lte(until ?? end),
			]),
	)
	return { until, messages: Option.match(counted, { onNone: () => 0, onSome: (row) => row.messages }) }
})

/** Whether the organization had mounted the conversation before `share`, and its channel has a reader. */
const isRemounted = Effect.fnUntraced(function* (share: EndedShare) {
	if (share.channelDeletedAt !== null) return false
	const db = yield* Database.Database
	const earlier = yield* db.first(
		SQLite.from(schema.connectConversationChannelsTable, "m")
			.innerJoin(schema.channelsTable, "c", (m, c) => c.id.eq(m.channelId))
			.select("id")
			.where(($) => [
				$.conversationId.eq(share.conversationId),
				$.role.eq("guest"),
				$.createdAt.lt(share.createdAt),
			])
			.limit(1),
	)
	if (Option.isNone(earlier)) return false
	const reader = yield* db.first(
		SQLite.from(schema.channelAccessTable)
			.select("userId")
			.where(($) => [$.channelId.eq(share.channelId)])
			.limit(1),
	)
	return Option.isSome(reader)
})

/** The next ended shares after `progress`, counted; `null` when there are none left. */
const countNext = Effect.fnUntraced(function* (progress: Progress) {
	const shares = yield* endedShares(progress.after)
	// Another share comes first now, or this one is active again: what was counted of it starts over.
	if (progress.within !== null && shares[0]?.id !== progress.within) {
		return {
			...progress,
			within: null,
			until: null,
			kept: 0,
			messages: progress.messages - progress.kept,
			steps: progress.steps + 1,
			attempts: 0,
		} satisfies Progress
	}
	if (shares.length === 0) return null
	const searchable = yield* searchAvailable
	let next: Progress = { ...progress, steps: progress.steps + 1, attempts: 0 }
	let left = MESSAGES_PER_STEP
	for (const share of shares) {
		const end = (share.deletedAt ?? share.updatedAt).getTime()
		const found = searchable
			? yield* countMessages(share.channelId, next.until, end, left)
			: { until: null, messages: 0 }
		const kept = next.kept + found.messages
		next = { ...next, messages: next.messages + found.messages }
		// The step is full within this share: the next one goes on in it.
		if (found.until !== null) return { ...next, within: share.id, until: found.until, kept }
		const again = yield* isRemounted(share)
		next = {
			...next,
			after: share.id,
			within: null,
			until: null,
			kept: 0,
			ended: next.ended + 1,
			indexed: next.indexed + (kept > 0 ? 1 : 0),
			remounted: next.remounted + (again ? 1 : 0),
			remountedIndexed: next.remountedIndexed + (again && kept > 0 ? 1 : 0),
			withoutIndex: next.withoutIndex + (searchable ? 0 : 1),
		}
		left -= found.messages
	}
	return next
})

const totalsOf = (progress: Progress, failed: 0 | 1) => ({
	"share.failed": failed,
	"share.steps": progress.steps,
	"share.ended": progress.ended,
	"share.indexed": progress.indexed,
	"share.indexed_messages": progress.messages,
	"share.remounted": progress.remounted,
	"share.remounted_indexed": progress.remountedIndexed,
	"share.without_index": progress.withoutIndex,
})

export const shareCheck = makeOneTimeCount({
	key: "shareCheck",
	report: REPORT,
	start: START,
	progress: Progress,
	next: countNext,
	totals: totalsOf,
})
