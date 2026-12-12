/**
 * The channel header's messages and the writes it makes (a notification choice, unhiding a DM,
 * following a thread). Apart from `ChannelHeader` so the phone's channel menu (`../ChannelMenu`),
 * which the header draws, reaches them without an import cycle.
 */
import { Command, Component, UiSchema } from "@effect/ui"
import { ChannelMember } from "@hazel/domain/models"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { ChannelId, ChannelMemberId } from "@hazel/schema"
import { Clock, Effect, Match, Schema } from "effect"
import { VoiceCallGlance } from "../../app/voice"
import { CustomerGlance } from "./CustomerCard"
import { HeaderChannel, HeaderMember, Presence, SyncProvider } from "./model"
import { NotificationChoice } from "./notifications"

/** Why a write the header makes failed: the membership is gone, or anything else. */
export const HeaderFailure = Schema.Literals(["MemberNotFound", "Other"])
export type HeaderFailure = typeof HeaderFailure.Type

export const ChannelHeaderMessage = UiSchema.TaggedEnum({
	UpdatedChannel: { channel: Schema.NullOr(HeaderChannel) },
	UpdatedParent: { channel: Schema.NullOr(HeaderChannel) },
	UpdatedMembers: { members: Schema.Array(HeaderMember) },
	UpdatedInheritedLevel: { level: ChannelMember.NotificationLevel },
	UpdatedPresence: { presence: Presence },
	UpdatedCustomer: { customer: Schema.NullOr(CustomerGlance) },
	UpdatedOwnerName: { name: Schema.NullOr(Schema.String) },
	UpdatedSync: { provider: SyncProvider },
	PressedBack: {},
	PressedParentCrumb: {},
	SelectedBellEntry: { id: Schema.String },
	SucceededNotificationChoice: { choice: NotificationChoice },
	FailedNotificationChoice: { reason: HeaderFailure },
	PressedUnhide: {},
	SucceededUnhide: {},
	FailedUnhide: { reason: HeaderFailure },
	PressedFollowThread: {},
	SucceededFollowThread: {},
	FailedFollowThread: {},
	UpdatedVoice: { call: Schema.NullOr(VoiceCallGlance) },
	PressedStartCall: {},
	PressedOpenCall: {},
	/** The channel's details, beside it (regular) or pushed over it (compact). */
	PressedDetails: {},
})
export type ChannelHeaderMessage = typeof ChannelHeaderMessage.Type

const failureOf = (error: { readonly _tag: string }): HeaderFailure =>
	error._tag === "ChannelMemberNotFoundError" ? "MemberNotFound" : "Other"

/** A mute, unmute, level or unfollow (`writeChoice`): optimistic, so the bell changes at once. */
export class WriteNotificationChoice extends Command.Service<WriteNotificationChoice>()(
	"hazel/chat/header/WriteNotificationChoice",
	{ args: { memberId: ChannelMemberId, choice: NotificationChoice }, success: ChannelHeaderMessage },
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			const update = data.actions.updateChannelMemberAction
			return ({ memberId, choice }) =>
				Match.valueTags(choice, {
					Mute: ({ minutes }) =>
						Effect.flatMap(Clock.currentTimeMillis, (nowMs) =>
							update(
								minutes === null
									? { memberId, isMuted: true, mutedUntil: null }
									: {
											memberId,
											isMuted: false,
											mutedUntil: new Date(nowMs + minutes * 60_000),
										},
							),
						),
					Unmute: () => update({ memberId, isMuted: false, mutedUntil: null }),
					SetLevel: ({ level }) => update({ memberId, notificationLevel: level }),
					Unfollow: () =>
						rpc("channelMember.delete", {
							id: memberId,
							organizationId: data.hints.orgOfChannelMember(memberId),
						}),
				}).pipe(
					Effect.provideService(HazelRpc, rpc),
					Effect.as(ChannelHeaderMessage.SucceededNotificationChoice({ choice })),
					// BOUNDARY: every failure reads as one of two here (the optimistic row rolls back).
					Effect.tapError((error) => Effect.logWarning("notification choice failed", error)),
					Effect.catch((error) =>
						Effect.succeed(
							ChannelHeaderMessage.FailedNotificationChoice({ reason: failureOf(error) }),
						),
					),
				)
		}),
	)
}

/** "Unhide conversation": the signed-in user's hidden DM membership comes back. */
export class UnhideConversation extends Command.Service<UnhideConversation>()(
	"hazel/chat/header/UnhideConversation",
	{ args: { memberId: ChannelMemberId }, success: ChannelHeaderMessage },
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			return ({ memberId }) =>
				data.actions.updateChannelMemberAction({ memberId, isHidden: false }).pipe(
					Effect.provideService(HazelRpc, rpc),
					Effect.as(ChannelHeaderMessage.SucceededUnhide()),
					Effect.tapError((error) => Effect.logWarning("unhide failed", error)),
					Effect.catch((error) =>
						Effect.succeed(ChannelHeaderMessage.FailedUnhide({ reason: failureOf(error) })),
					),
				)
		}),
	)
}

/** "Follow thread" on a thread the user does not follow (its access is its parent's). */
export class FollowThread extends Command.Service<FollowThread>()("hazel/chat/header/FollowThread", {
	args: { channelId: ChannelId },
	success: ChannelHeaderMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return ({ channelId }) =>
				rpc("channelMember.create", { channelId }).pipe(
					Effect.as(ChannelHeaderMessage.SucceededFollowThread()),
					Effect.tapError((error) => Effect.logWarning("follow thread failed", error)),
					Effect.orElseSucceed(() => ChannelHeaderMessage.FailedFollowThread()),
				)
		}),
	)
}

/** Shows the channel's details: the page that draws the header decides where (`channelHeaderLayer`). */
export class OpenDetails extends Command.Service<OpenDetails>()("hazel/chat/header/OpenDetails", {
	args: {},
	success: Component.Noop,
}) {
	static readonly layerWith = (open: Effect.Effect<void>) =>
		this.toLayer(Effect.succeed(() => Effect.as(open, Component.noop)))
}
