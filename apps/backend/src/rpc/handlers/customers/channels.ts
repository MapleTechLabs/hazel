/** The customers linked channels and their issues (part of `CustomerQueueRpcs`): any member. */
import { Database, SQLite, schema } from "@hazel/db"
import { InternalServerError } from "@hazel/domain"
import { CustomerQueueRpcs } from "@hazel/domain/rpc"
import { Effect, Option } from "effect"
import { Directory } from "../../../services/directory"
import { requireMember, requireOwnOrganization } from "../../../worker/objects/customers/access"
import { callObject } from "../../../worker/objects/calls"
import {
	decidedForCustomer,
	eventReasons,
	openSuggestion,
} from "../../../worker/objects/customers/channel-suggestions"
import { linkChannelNow, publishChannelCustomers } from "../../../worker/objects/customers/channels"
import { liveAccount } from "../../../worker/objects/customers/read"
import { channelTarget } from "../../../worker/objects/kinds"
import { SupportMessageCall } from "../../../worker/objects/channel/support-message"
import {
	insertIssue,
	issueAt,
	ensureOpenedEvent,
	issuePatch,
	ISSUE_STATUS_VERB,
	linkedAccountOf,
	recordedSideOf,
	updateIssueRow,
} from "../../../worker/objects/customers/issues"
import {
	remap,
	currentTime,
	notFound,
	invalid,
	withTx,
	txOnly,
	hazelEvent,
	requirePerson,
	requireAccount,
	checkChannel,
} from "./shared"
import type { RpcGroup } from "effect/rpc"

type QueueHandlers = RpcGroup.HandlersFrom<RpcGroup.Rpcs<typeof CustomerQueueRpcs>>

/** The linked-channel and issue handlers of `CustomerQueueRpcs`. */
export const channelHandlers = Effect.gen(function* () {
	const db = yield* Database.Database
	const directory = yield* Directory

	return {
		"customers.channel.link": Effect.fn("Customers.channelLink")(function* ({
			id,
			accountId,
			channelId,
			organizationId: payloadOrg,
		}) {
			const organizationId = yield* requireOwnOrganization(payloadOrg)
			const actor = yield* requireMember
			// Before asking the org: an unknown account is answered without waking it.
			yield* requireAccount(accountId)
			const check = yield* checkChannel(organizationId, channelId, actor.userId)
			if (check === "not_found") return yield* notFound("channel", channelId)
			if (check === "not_linkable") {
				return yield* invalid("Only channels can be linked to a customer, not threads or DMs")
			}
			const now = yield* currentTime
			// The link is the customer's: stored on its group's primary, whichever environment
			// it was linked from (`linkChannel`, shared with accepted and automatic suggestions).
			return yield* withTx(
				Effect.gen(function* () {
					return yield* linkChannelNow({
						organizationId,
						account: yield* requireAccount(accountId),
						channelId,
						actor: actor.userId,
						now,
						id,
					})
				}),
			)
		}, remap),

		"customers.channel.suggestion.accept": Effect.fn("Customers.channelSuggestionAccept")(function* ({
			suggestionId,
			organizationId: payloadOrg,
		}) {
			const organizationId = yield* requireOwnOrganization(payloadOrg)
			const actor = yield* requireMember
			const found = yield* openSuggestion(suggestionId)
			if (Option.isNone(found)) return yield* notFound("suggestion", suggestionId)
			const { channelId, accountId } = found.value
			// Its customer decided the channel through another account of the group.
			if (yield* decidedForCustomer(found.value)) return yield* notFound("suggestion", suggestionId)
			const check = yield* checkChannel(organizationId, channelId, actor.userId)
			if (check === "not_found") return yield* notFound("suggestion", suggestionId)
			if (check === "not_linkable") {
				return yield* invalid("Only channels can be linked to a customer, not threads or DMs")
			}
			const now = yield* currentTime
			return yield* withTx(
				Effect.gen(function* () {
					// Decided while the channel was checked (another tab, a refresh).
					const still = yield* openSuggestion(suggestionId)
					if (Option.isNone(still) || (yield* decidedForCustomer(still.value))) {
						return yield* notFound("suggestion", suggestionId)
					}
					// The account as it is now: its group may have changed during the check.
					const account = yield* liveAccount(accountId)
					if (Option.isNone(account)) return yield* notFound("account", accountId)
					return yield* linkChannelNow({
						organizationId,
						account: account.value,
						channelId,
						actor: actor.userId,
						now,
						suggestionId,
						// Name-free: events reach every member, channel names may be private.
						event: {
							title: "Channel linked",
							data: { suggestionId, reasons: eventReasons(still.value.reasons) },
						},
					})
				}),
			)
		}, remap),

		"customers.channel.suggestion.dismiss": Effect.fn("Customers.channelSuggestionDismiss")(function* ({
			suggestionId,
			organizationId: payloadOrg,
		}) {
			const organizationId = yield* requireOwnOrganization(payloadOrg)
			const actor = yield* requireMember
			const found = yield* openSuggestion(suggestionId)
			if (Option.isNone(found)) return yield* notFound("suggestion", suggestionId)
			const check = yield* checkChannel(organizationId, found.value.channelId, actor.userId)
			if (check === "not_found") return yield* notFound("suggestion", suggestionId)
			const now = yield* currentTime
			return yield* txOnly(
				Effect.gen(function* () {
					const still = yield* openSuggestion(suggestionId)
					if (Option.isNone(still)) return yield* notFound("suggestion", suggestionId)
					// Remembered for good: that account is never suggested for that channel again.
					yield* db.run(
						SQLite.update(schema.customerChannelSuggestionsTable)
							.set({
								status: "dismissed",
								decidedBy: actor.userId,
								decidedAt: now,
								updatedAt: now,
							})
							.where(($) => [$.id.eq(suggestionId)]),
					)
				}),
			)
		}, remap),

		"customers.issue.update": Effect.fn("Customers.issueUpdate")(function* ({
			issueId,
			status,
			triage,
			priority,
			assigneeUserId,
			tags,
		}) {
			const actor = yield* requireMember
			yield* requirePerson(assigneeUserId)
			const now = yield* currentTime
			return yield* txOnly(
				Effect.gen(function* () {
					const found = yield* db.first(
						SQLite.from(schema.customerIssuesTable)
							.select()
							.where(($) => [$.id.eq(issueId), $.deletedAt.isNull()])
							.limit(1),
					)
					if (Option.isNone(found)) return yield* notFound("issue", issueId)
					const issue = found.value
					const patch = issuePatch(
						issue,
						{ status, triage, priority, assigneeUserId, tags },
						actor.userId,
						now,
					)
					if (Object.keys(patch).length === 0) return
					yield* updateIssueRow(issue, patch)
					// Filing an issue that was already closed moves no status: nothing to record.
					if (patch.triage === "chatter" && patch.status !== undefined) {
						yield* hazelEvent(
							issue.accountId,
							actor.userId,
							"issue.closed",
							`Not support: ${issue.title}`,
							{ issueId, from: issue.status, to: patch.status, triage: "chatter" },
							now,
						)
					} else if (patch.triage === "support" && issue.triage === "chatter") {
						// Filed by the model, it left the timeline: it opens there again first.
						yield* ensureOpenedEvent(issue, now)
						yield* hazelEvent(
							issue.accountId,
							actor.userId,
							"issue.reopened",
							`Marked as support: ${issue.title}`,
							{ issueId, from: issue.status, to: patch.status, triage: "support" },
							now,
						)
					} else if (patch.status !== undefined) {
						yield* hazelEvent(
							issue.accountId,
							actor.userId,
							patch.status === "closed"
								? "issue.closed"
								: issue.status === "closed"
									? "issue.reopened"
									: "issue.status_changed",
							`${ISSUE_STATUS_VERB[patch.status]}: ${issue.title}`,
							{ issueId, from: issue.status, to: patch.status },
							now,
						)
					}
					if (patch.assigneeUserId !== undefined) {
						yield* hazelEvent(
							issue.accountId,
							actor.userId,
							"issue.assigned",
							`${patch.assigneeUserId === null ? "Unassigned" : "Assigned"}: ${issue.title}`,
							{ issueId, assigneeUserId: patch.assigneeUserId },
							now,
						)
					}
				}),
			)
		}, remap),

		"customers.issue.createFromMessage": Effect.fn("Customers.issueCreateFromMessage")(function* ({
			channelId,
			messageId,
		}) {
			const actor = yield* requireMember
			const link = yield* linkedAccountOf(channelId)
			if (Option.isNone(link)) {
				return yield* invalid("Issues open on messages in channels linked to a customer")
			}
			const now = yield* currentTime
			/**
			 * A member asking for an issue on a message says it is support: one filed as chatter
			 * comes back, and one the model has not judged yet is theirs, not its to file.
			 */
			const asSupport = Effect.fnUntraced(function* (found: schema.CustomerIssue) {
				const patch = issuePatch(found, { triage: "support" }, actor.userId, now)
				if (Object.keys(patch).length === 0) return found
				const issue = yield* updateIssueRow(found, patch)
				if (found.triage !== "chatter") return issue
				yield* ensureOpenedEvent(found, now)
				yield* hazelEvent(
					issue.accountId,
					actor.userId,
					"issue.reopened",
					`Marked as support: ${issue.title}`,
					{ issueId: issue.id, from: found.status, to: issue.status, triage: "support" },
					now,
				)
				return issue
			})
			const existing = yield* issueAt(channelId, messageId)
			if (Option.isSome(existing)) {
				if (existing.value.triage === "support") return yield* withTx(Effect.succeed(existing.value))
				return yield* withTx(
					Effect.gen(function* () {
						const filed = yield* issueAt(channelId, messageId)
						if (Option.isNone(filed)) return yield* notFound("message", messageId)
						return yield* asSupport(filed.value)
					}),
				)
			}
			// The message, if the caller reads the channel, asked of the `ChannelObject` holding it:
			// the host channel's for a Connect guest org's mount.
			const holder = Option.match(yield* directory.channel(channelId), {
				onNone: () => channelId,
				onSome: (row) => row.hostChannelId ?? channelId,
			})
			const message = yield* callObject(SupportMessageCall, channelTarget(holder), {
				messageId,
				userId: actor.userId,
			}).pipe(
				Effect.catchTags({
					MessageNotFoundError: () => Effect.fail(notFound("message", messageId)),
					ObjectCallError: (cause) =>
						Effect.fail(
							InternalServerError.withCause({
								message: "Could not read the message",
								detail: cause.message,
								cause,
							}),
						),
				}),
			)
			const side = yield* recordedSideOf(message.authorId)
			return yield* withTx(
				Effect.gen(function* () {
					// A relay may have opened it meanwhile, and triage filed it.
					const raced = yield* issueAt(channelId, messageId)
					if (Option.isSome(raced)) return yield* asSupport(raced.value)
					return yield* insertIssue({
						organizationId: link.value.organizationId,
						accountId: link.value.accountId,
						channelId,
						threadChannelId: message.threadChannelId,
						message: {
							messageId,
							authorId: message.authorId,
							side,
							sentAt: new Date(message.sentAt),
							content: message.content,
						},
						createdByUserId: actor.userId,
					})
				}),
			)
		}, remap),

		"customers.channel.unlink": Effect.fn("Customers.channelUnlink")(function* ({
			channelId,
			organizationId: payloadOrg,
		}) {
			const organizationId = yield* requireOwnOrganization(payloadOrg)
			const actor = yield* requireMember
			// As for linking: a channel the caller cannot see is not theirs to unlink.
			const check = yield* checkChannel(organizationId, channelId, actor.userId)
			if (check === "not_found") return yield* notFound("channel", channelId)
			const now = yield* currentTime
			return yield* txOnly(
				Effect.gen(function* () {
					const current = yield* db.first(
						SQLite.from(schema.customerChannelLinksTable)
							.select("id", "accountId")
							.where(($) => [$.channelId.eq(channelId), $.deletedAt.isNull()])
							.limit(1),
					)
					if (Option.isNone(current)) return
					yield* db.run(
						SQLite.update(schema.customerChannelLinksTable)
							.set({ deletedAt: now, updatedAt: now })
							.where(($) => [$.id.eq(current.value.id)]),
					)
					yield* hazelEvent(
						current.value.accountId,
						actor.userId,
						"channel.unlinked",
						"Channel unlinked",
						{ channelId },
						now,
					)
					yield* publishChannelCustomers(organizationId)
				}),
			)
		}, remap),
	} satisfies Partial<QueueHandlers>
})
