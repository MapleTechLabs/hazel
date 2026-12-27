import { DEFAULT_THREAD_NAME, derivedThreadChannelId } from "@hazel/domain/thread-id"
import { ChannelMemberRepo, ChannelRepo, OrganizationMemberRepo, UserRepo } from "@hazel/backend-core"
import { Database, SQLite, schema } from "@hazel/db"
import {
	CurrentUser,
	DmChannelAlreadyExistsError,
	ErrorUtils,
	InternalServerError,
	InvalidChannelRequestError,
	UnauthorizedError,
	withRemapDbErrors,
} from "@hazel/domain"
import { type ChannelId, type MessageId, OrganizationId, type UserId } from "@hazel/schema"
import { ChannelNotFoundError, ChannelResponse, ChannelRpcs } from "@hazel/domain/rpc"
import { Effect, Option } from "effect"
import { generateTransactionId } from "../../lib/create-transactionId"
import { ChannelPolicy } from "../../policies/channel-policy"
import { UserPolicy } from "../../policies/user-policy"
import { callObject } from "../../worker/objects/calls"
import { MessageThreadCall } from "../../worker/objects/channel/api-messages"
import { BotGatewayEffects } from "../../worker/objects/effects/bot-gateway-effects"
import { ChannelEffects } from "../../worker/objects/effects/channel-effects"
import { enqueueEffect } from "../../worker/objects/effects/registry"
import { channelTarget } from "../../worker/objects/kinds"
import { readsChannel, syncChannelAccess, syncChannelTree } from "../../worker/objects/org/channel-access"
import { forgetChannelCustomer } from "../../worker/objects/org/channel-customers"
import { hostChannelOf, publishHostChannel } from "../../worker/objects/org/connect"
import { withoutLastMessage } from "../../worker/objects/org/dm-last-message"
import { ChannelViewers } from "../../services/channel-viewers"
import { Directory } from "../../services/directory"
import { requestThreadName } from "../../worker/objects/channel/message-events"
import { readThreadOrigin } from "../../worker/objects/channel/thread"

/**
 * Channel RPC handlers. Run in the channel's `OrgObject` (`rpc/routing.ts`), except
 * `channel.generateName` (the thread's `ChannelObject`).
 *
 * Every write recomputes `channel_access` org-locally and projects it (`syncChannelAccess` /
 * `syncChannelTree`: `setViewers` to the channel's `ChannelObject`, its `channel_index` row);
 * bots get `channel.*` events from the outbox. `channel.createThread` links the parent message in
 * the parent's `ChannelObject` (`channel.setThreadChannel`).
 */
export const ChannelRpcLive = ChannelRpcs.toLayer(
	Effect.gen(function* () {
		const db = yield* Database.Database
		const channelMemberRepo = yield* ChannelMemberRepo
		const channelPolicy = yield* ChannelPolicy
		const userPolicy = yield* UserPolicy
		const channelRepo = yield* ChannelRepo
		const organizationMemberRepo = yield* OrganizationMemberRepo
		const userRepo = yield* UserRepo
		const directory = yield* Directory

		/**
		 * A client-chosen channel id must be new everywhere: an id another org's channel holds
		 * would otherwise be routed to that channel's object (`channel_index`).
		 */
		const requireUnusedChannelId = Effect.fn("ChannelRpc.requireUnusedChannelId")(function* (
			id: ChannelId,
		) {
			const indexed = yield* directory.channel(id)
			if (Option.isSome(indexed)) {
				return yield* new InvalidChannelRequestError({ message: "The channel id is already taken" })
			}
		})

		/** The caller reads the channel (its `channel_access`, as the client's channel list). */
		const requireChannelReader = Effect.fn("ChannelRpc.requireChannelReader")(function* (
			channelId: ChannelId,
			userId: UserId,
		) {
			if (yield* readsChannel(channelId, userId)) return
			return yield* new UnauthorizedError({
				message: "You can't read this channel",
				detail: `channelId=${channelId}`,
			})
		})

		/** The message is in the channel: asked of the `ChannelObject` holding it, the host's for a mount. */
		const requireMessage = Effect.fn("ChannelRpc.requireMessage")(function* (
			channelId: ChannelId,
			messageId: MessageId,
			userId: UserId,
		) {
			const holder = (yield* hostChannelOf(channelId)) ?? channelId
			yield* callObject(MessageThreadCall, channelTarget(holder), { userId, messageId }).pipe(
				Effect.catchTag("ObjectCallError", (cause) =>
					Effect.fail(
						InternalServerError.withCause({
							message: "Could not read the message",
							detail: cause.message,
							cause,
						}),
					),
				),
			)
		})

		/** The installed bots hear about it after the commit (outbox). */
		const channelEvent = (
			eventType: "channel.create" | "channel.update" | "channel.delete",
			channel: ChannelResponse["data"],
		) => enqueueEffect(BotGatewayEffects.channelEvent, { kind: "bot-gateway" }, { eventType, channel })

		const addMember = (channelId: ChannelId, userId: UserId) =>
			channelMemberRepo.insert({
				channelId,
				userId,
				isHidden: false,
				isMuted: false,
				isFavorite: false,
				lastSeenMessageId: null,
				notificationCount: 0,
				joinedAt: new Date(),
				deletedAt: null,
			})

		return {
			"channel.create": ({ id, addAllMembers, ...payload }) =>
				db
					.transaction(
						Effect.gen(function* () {
							const user = yield* CurrentUser.Context

							const insertData = id
								? { id, ...payload, deletedAt: null }
								: { ...payload, deletedAt: null }

							yield* channelPolicy.canCreate(payload.organizationId)
							if (id) yield* requireUnusedChannelId(id)
							const createdChannel = yield* channelRepo
								.insert(insertData as typeof payload & { deletedAt: null })
								.pipe(Effect.map((res) => res[0]!))

							yield* addMember(createdChannel.id, user.id)

							if (addAllMembers) {
								const orgMembers = yield* organizationMemberRepo.findAllByOrganization(
									payload.organizationId,
								)
								yield* Effect.forEach(
									orgMembers.filter((m) => m.userId !== user.id),
									(member) => addMember(createdChannel.id, member.userId),
									{ discard: true },
								)
							}

							// Recompute access, then project it to the new ChannelObject and the
							// directory's channel_index (outbox; delivered right after the answer).
							yield* syncChannelAccess(createdChannel.id, { grant: true })
							yield* channelEvent("channel.create", createdChannel)

							const txid = yield* generateTransactionId()

							return new ChannelResponse({
								data: createdChannel,
								transactionId: txid,
							})
						}),
					)
					.pipe(withRemapDbErrors("Channel", "create")),

			"channel.update": ({ id, ...payload }) =>
				db
					.transaction(
						Effect.gen(function* () {
							const user = yield* CurrentUser.Context
							yield* channelPolicy.canUpdate(id)
							const updatedChannel = yield* channelRepo.update({
								id,
								...payload,
							})

							// A type change moves its readers, and its threads' with it.
							yield* syncChannelTree(id)
							// A shared channel: the guests' mounts follow its name, icon and type.
							yield* publishHostChannel(id)
							yield* channelEvent("channel.update", updatedChannel)

							const txid = yield* generateTransactionId()

							return new ChannelResponse({
								data: (yield* readsChannel(id, user.id))
									? updatedChannel
									: withoutLastMessage(updatedChannel),
								transactionId: txid,
							})
						}),
					)
					.pipe(withRemapDbErrors("Channel", "update")),

			"channel.delete": ({ id }) =>
				db
					.transaction(
						Effect.gen(function* () {
							yield* channelPolicy.canDelete(id)
							const existing = yield* channelRepo.findById(id)
							// Soft delete: the row stays so its projection (no viewers, an index row
							// marked deleted) can say so; its threads lose their readers with it.
							yield* db.run(
								SQLite.update(schema.channelsTable)
									.set({ deletedAt: new Date() })
									.where(($) => [$.id.eq(id), $.deletedAt.isNull()]),
							)
							yield* syncChannelTree(id)
							if (Option.isSome(existing)) {
								yield* channelEvent("channel.delete", existing.value)
								yield* forgetChannelCustomer(existing.value.organizationId, id)
							}

							const txid = yield* generateTransactionId()

							return { transactionId: txid }
						}),
					)
					.pipe(withRemapDbErrors("Channel", "delete")),

			"channel.createDm": (payload) =>
				db
					.transaction(
						Effect.gen(function* () {
							const user = yield* CurrentUser.Context
							const organizationId = OrganizationId.make(payload.organizationId)

							if (payload.type === "single" && payload.participantIds.length !== 1) {
								return yield* new InvalidChannelRequestError({
									message: "DM channels must have exactly one other participant",
								})
							}

							if (payload.type === "single") {
								const existingChannel = yield* channelMemberRepo.findExistingSingleDmChannel(
									user.id,
									payload.participantIds[0],
									organizationId,
								)
								if (Option.isSome(existingChannel)) {
									return yield* new DmChannelAlreadyExistsError({
										message: "A direct message channel already exists with this user",
										detail: `Channel ID: ${existingChannel.value.id}`,
									})
								}
							}

							// Name single DMs after both people (the org's `users` projection).
							let channelName = payload.name
							if (payload.type === "single") {
								yield* userPolicy.canRead(payload.participantIds[0]!)
								const otherUser = yield* userRepo.findById(payload.participantIds[0])
								const currentUser = yield* userRepo.findById(user.id)
								if (Option.isSome(otherUser) && Option.isSome(currentUser)) {
									const names = [
										`${currentUser.value.firstName} ${currentUser.value.lastName}`.trim(),
										`${otherUser.value.firstName} ${otherUser.value.lastName}`.trim(),
									].sort()
									channelName = names.join(", ")
								}
							}

							yield* channelPolicy.canCreate(organizationId)
							const createdChannel = yield* channelRepo
								.insert({
									name: channelName || "Group Channel",
									icon: null,
									type: payload.type,
									organizationId,
									parentChannelId: null,
									sectionId: null,
									deletedAt: null,
								})
								.pipe(Effect.map((res) => res[0]!))

							yield* addMember(createdChannel.id, user.id)
							for (const participantId of new Set(payload.participantIds)) {
								if (participantId !== user.id)
									yield* addMember(createdChannel.id, participantId)
							}

							yield* syncChannelAccess(createdChannel.id, { grant: true })
							yield* channelEvent("channel.create", createdChannel)

							const txid = yield* generateTransactionId()

							return new ChannelResponse({
								data: createdChannel,
								transactionId: txid,
							})
						}),
					)
					.pipe(withRemapDbErrors("Channel", "create")),

			"channel.createThread": ({
				id,
				messageId,
				organizationId: requestedOrganizationId,
				channelId: parentChannelId,
				name,
			}) =>
				Effect.gen(function* () {
					const user = yield* CurrentUser.Context

					// The message lives in the parent's ChannelObject; the client names its
					// channel. The parent's link is set there, through the outbox.
					if (parentChannelId === undefined) {
						return yield* new InvalidChannelRequestError({
							message: "channel.createThread needs the message's `channelId`",
						})
					}
					// A retried create (same id) returns the thread it made. Without an id from the
					// caller the id follows from the message, so retries and racing bots agree too.
					const threadId = id ?? (yield* derivedThreadChannelId(messageId))

					/** The thread replies go to when there is one, for a caller who reads the parent. */
					const existingThread = Effect.gen(function* () {
						const parentChannel = yield* channelRepo.findById(parentChannelId)
						if (Option.isNone(parentChannel) || parentChannel.value.deletedAt !== null) {
							return yield* new InternalServerError({
								message: "Parent channel for message was not found",
								detail: `messageId=${messageId} parentChannelId=${parentChannelId}`,
							})
						}
						const parent = parentChannel.value
						yield* channelPolicy.canCreate(parent.organizationId)
						yield* requireChannelReader(parentChannelId, user.id)

						// A message inside a thread replies in that thread.
						if (parent.type === "thread") return { parent, thread: Option.some(parent) }

						if (requestedOrganizationId && requestedOrganizationId !== parent.organizationId) {
							return yield* new InvalidChannelRequestError({
								message: "The thread's organization does not match the message's",
							})
						}
						const thread = yield* channelRepo.findById(threadId)
						if (
							Option.isSome(thread) &&
							(thread.value.type !== "thread" ||
								thread.value.parentChannelId !== parentChannelId)
						) {
							return yield* new InvalidChannelRequestError({
								message: "The thread id is taken by another channel",
							})
						}
						return { parent, thread }
					})

					// Asked of the other stores before the transaction, which then looks again.
					const found = yield* existingThread
					if (Option.isNone(found.thread)) {
						yield* requireMessage(parentChannelId, messageId, user.id)
						// Last, so little time passes between this answer and the transaction.
						yield* requireUnusedChannelId(threadId).pipe(
							// Taken by this very thread, when another request opened it meanwhile.
							Effect.catchTag("InvalidChannelRequestError", (taken) =>
								Effect.flatMap(existingThread, ({ thread }) =>
									Option.isSome(thread) ? Effect.void : Effect.fail(taken),
								),
							),
						)
					}

					return yield* db.transaction(
						Effect.gen(function* () {
							const { parent, thread } = yield* existingThread
							if (Option.isSome(thread)) {
								return new ChannelResponse({
									data: thread.value,
									transactionId: yield* generateTransactionId(),
								})
							}

							const createdChannel = yield* channelRepo
								.insert({
									id: threadId,
									name: name ?? DEFAULT_THREAD_NAME,
									icon: null,
									type: "thread" as const,
									organizationId: parent.organizationId,
									parentChannelId,
									sectionId: null,
									deletedAt: null,
								} as never)
								.pipe(Effect.map((res) => res[0]!))

							yield* addMember(createdChannel.id, user.id)
							yield* syncChannelAccess(createdChannel.id, { grant: true })
							// First link wins in the parent (two racing creates leave one orphan).
							yield* enqueueEffect(
								ChannelEffects.setThreadChannel,
								channelTarget(parentChannelId),
								{
									messageId,
									threadChannelId: createdChannel.id,
								},
							)

							const txid = yield* generateTransactionId()

							return new ChannelResponse({
								data: createdChannel,
								transactionId: txid,
							})
						}),
					)
				}).pipe(withRemapDbErrors("Channel", "create")),

			"channel.generateName": ({ channelId }) =>
				Effect.gen(function* () {
					// Runs in the thread's `ChannelObject`: authorized by its viewers, the original
					// message from its thread origin; the alarm names it (`ai.nameThread`).
					const viewers = yield* ChannelViewers.make
					yield* ErrorUtils.refailUnauthorized(
						"Channel",
						"update",
					)(viewers.require(channelId, "channels:write"))
					const origin = yield* readThreadOrigin.pipe(
						withRemapDbErrors("Channel", "select", channelId),
					)
					if (Option.isNone(origin)) {
						return yield* new InvalidChannelRequestError({
							message: "Only threads with an original message can be named",
						})
					}
					const organizationId = yield* viewers.organizationId.pipe(
						withRemapDbErrors("Channel", "select", channelId),
					)
					if (Option.isNone(organizationId)) {
						return yield* new ChannelNotFoundError({ channelId })
					}
					yield* db.transaction(requestThreadName(organizationId.value, channelId, null)).pipe(
						Effect.catchTag("SchemaError", (error) => Effect.die(error)),
						withRemapDbErrors("Channel", "update", channelId),
					)
					return { success: true }
				}).pipe(Effect.withSpan("Channel.generateName", { attributes: { "channel.id": channelId } })),
		}
	}),
)
