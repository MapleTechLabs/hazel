/**
 * The channel header (`ChatHeader`): the channel's name, a thread's parent, a DM's people and the
 * partner's presence; the bell (`notifications.ts`), the pins (`../pins/PinnedMessages.ts`), the linked
 * customer's chip and card (`CustomerCard.ts`), "Unhide conversation" on a hidden DM and "Follow thread"
 * on a thread the user does not follow; and the voice call: a phone button that starts one, or "In call"
 * with its people while the user is in it.
 */
import { Subscription } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { ChannelId, type MessageId, OrganizationId, UserId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Option, Schema, Stream } from "effect"
import { JoinVoice, Navigate, ShowToast } from "../../app/requests"
import { AppRoute, hrefOf } from "../../app/route"
import { VoiceCallGlance, VoicePresence } from "../../app/voice"
import { initialsOf, isDmType } from "../../channel-sidebar/model"
import { ChannelMenu } from "../ChannelMenu"
import { PinnedMessages, pinnedMessagesLayer } from "../pins/PinnedMessages"
import {
	ChannelHeaderMessage,
	FollowThread,
	OpenDetails,
	UnhideConversation,
	WriteNotificationChoice,
} from "./commands"
import { CustomerCard, CustomerGlance } from "./CustomerCard"
import {
	bellLabelOf,
	currentMemberOf,
	dmTitleOf,
	HeaderChannel,
	HeaderMember,
	isMemberMutedNow,
	othersOf,
	partnerOf,
	Presence,
	SyncProvider,
} from "./model"
import { bellEntries, choiceOfKey, choiceToast } from "./notifications"
import {
	channelStream,
	customerStream,
	inheritedLevelStream,
	membersStream,
	ownerNameStream,
	presenceStream,
	syncStream,
} from "./queries"
import { ChannelMember } from "@hazel/domain/models"

export const ChannelHeaderProps = Schema.Struct({
	channelId: ChannelId,
	organizationId: OrganizationId,
	userId: UserId,
	orgSlug: Schema.String,
	/** The shell's clock, so a timed mute ends on time. */
	nowMs: Schema.Finite,
})
export type ChannelHeaderProps = typeof ChannelHeaderProps.Type

export const ChannelHeaderModel = Schema.Struct({
	channel: Schema.NullOr(HeaderChannel),
	parent: Schema.NullOr(HeaderChannel),
	/** Null until the members query answers. */
	members: Schema.NullOr(Schema.Array(HeaderMember)),
	inheritedLevel: Schema.NullOr(ChannelMember.NotificationLevel),
	presence: Presence,
	customer: Schema.NullOr(CustomerGlance),
	ownerName: Schema.NullOr(Schema.String),
	sync: SyncProvider,
	/** The user's own voice call, wherever it is; null without one (or on a host without calls). */
	voice: Schema.NullOr(VoiceCallGlance),
})
export type ChannelHeaderModel = typeof ChannelHeaderModel.Type

/** The header's title: the channel's name, or who a DM is with. Empty until the channel syncs. */
const titleOf = (model: ChannelHeaderModel, userId: UserId): string => {
	const { channel } = model
	if (channel === null) return ""
	return isDmType(channel.type) ? dmTitleOf(othersOf(model.members ?? [], userId)) : channel.name
}

/** What the phone button is called. */
const START_CALL = "Start voice call"

/**
 * What the phone button says on hover. Starting a call while in another channel's leaves that one,
 * so it says which.
 */
export const startCallHint = (elsewhere: VoiceCallGlance | null): string =>
	elsewhere === null ? START_CALL : `${START_CALL}. You'll leave the call in ${elsewhere.name}.`

/** The header's word for the call the user is in here: its state, then how many are in it. */
export const liveCallLabel = (call: VoiceCallGlance): string =>
	Match.value(call.phase).pipe(
		// It names the call: on a phone this is the whole name of an icon-only button.
		Match.when("Joining", () => "Connecting call…"),
		Match.when("Reconnecting", () => "Reconnecting call…"),
		// Alone there is nobody to count.
		Match.when("Connected", () => (call.people > 1 ? `In call · ${call.people}` : "In call")),
		Match.exhaustive,
	)

const toast = (intent: "success" | "error", title: string, description: string | null = null) =>
	ShowToast.make({ toast: { intent, title, description } })

const SOMETHING_WRONG = "Please try again."

/** Where the phone's back button leads: a thread's channel, the DMs tab, or the chat list. */
export const backHrefOf = (orgSlug: string, channel: HeaderChannel | null): string =>
	channel?.type === "thread" && channel.parentChannelId !== null
		? `/${orgSlug}/chat/${channel.parentChannelId}`
		: channel !== null && isDmType(channel.type)
			? `/${orgSlug}/chat/dms`
			: `/${orgSlug}/chat`

export const ChannelHeader = Hazel.component({
	name: "ChannelHeader",
	props: ChannelHeaderProps,
	model: ChannelHeaderModel,
	message: ChannelHeaderMessage,
}).make({
	init: () => ({
		channel: null,
		parent: null,
		members: null,
		inheritedLevel: null,
		presence: "offline" as const,
		customer: null,
		ownerName: null,
		sync: "none" as const,
		voice: null,
	}),
	update: {
		UpdatedChannel: ($, { channel }) => $.evolve({ channel: () => channel }),
		UpdatedParent: ($, { channel }) => $.evolve({ parent: () => channel }),
		UpdatedMembers: ($, { members }) => $.evolve({ members: () => members }),
		UpdatedInheritedLevel: ($, { level }) => $.evolve({ inheritedLevel: () => level }),
		UpdatedPresence: ($, { presence }) => $.evolve({ presence: () => presence }),
		UpdatedCustomer: ($, { customer }) => $.evolve({ customer: () => customer }),
		UpdatedOwnerName: ($, { name }) => $.evolve({ ownerName: () => name }),
		UpdatedSync: ($, { provider }) => $.evolve({ sync: () => provider }),
		PressedBack: ($) =>
			$.run(Navigate.make({ href: backHrefOf($.props.orgSlug, $.model.channel), replace: false })),
		PressedParentCrumb: ($) =>
			$.model.channel?.parentChannelId == null
				? $.model
				: $.run(
						Navigate.make({
							href: `/${$.props.orgSlug}/chat/${$.model.channel.parentChannelId}`,
							replace: false,
						}),
					),
		SelectedBellEntry: ($, { id }) => {
			const member = currentMemberOf($.model.members ?? [], $.props.userId)
			if (member === undefined) return $.model
			const wasMuted = member.isMuted || member.mutedUntilMs !== null
			return Option.match(choiceOfKey(id, wasMuted), {
				onNone: () => $.model,
				onSome: (choice) => $.run(WriteNotificationChoice.make({ memberId: member.id, choice })),
			})
		},
		SucceededNotificationChoice: ($, { choice }) => $.run(toast("success", choiceToast(choice))),
		FailedNotificationChoice: ($, { reason }) =>
			$.run(
				reason === "MemberNotFound"
					? toast("error", "Couldn't update notifications", "You are no longer in this channel.")
					: toast("error", "Something went wrong", SOMETHING_WRONG),
			),
		PressedUnhide: ($) => {
			const member = currentMemberOf($.model.members ?? [], $.props.userId)
			return member === undefined || !member.isHidden
				? $.model
				: $.run(UnhideConversation.make({ memberId: member.id }))
		},
		SucceededUnhide: ($) => $.run(toast("success", "Conversation unhidden")),
		FailedUnhide: ($, { reason }) =>
			$.run(
				reason === "MemberNotFound"
					? toast(
							"error",
							"Couldn't unhide the conversation",
							"You may no longer be in this conversation.",
						)
					: toast("error", "Something went wrong", SOMETHING_WRONG),
			),
		PressedFollowThread: ($) =>
			$.model.channel?.type === "thread"
				? $.run(FollowThread.make({ channelId: $.props.channelId }))
				: $.model,
		SucceededFollowThread: ($) => $.run(toast("success", "Following thread")),
		FailedFollowThread: ($) => $.run(toast("error", "Couldn't follow the thread")),
		UpdatedVoice: ($, { call }) => $.evolve({ voice: () => call }),
		// The call the user is already in here: asking for it again shows its call view.
		PressedOpenCall: ($) =>
			$.model.voice === null || $.model.voice.channelId !== $.props.channelId
				? $.model
				: $.run(JoinVoice.make({ channelId: $.props.channelId, name: $.model.voice.name })),
		PressedDetails: ($) => $.run(OpenDetails.make({})),
		PressedStartCall: ($) =>
			$.run(JoinVoice.make({ channelId: $.props.channelId, name: titleOf($.model, $.props.userId) })),
	},
	subscriptions: ({ props, model }) => {
		const partner =
			model.channel === null
				? undefined
				: partnerOf(model.channel, othersOf(model.members ?? [], props.userId))
		const parentId = model.channel?.type === "thread" ? model.channel.parentChannelId : null
		const ownerId = model.customer?.ownerUserId ?? null
		return [
			Subscription.make("channel", [props.channelId], ([channelId]) =>
				channelStream(channelId, (channel) => ChannelHeaderMessage.UpdatedChannel({ channel })),
			),
			Subscription.make("parent", [parentId ?? ""], ([id]) =>
				id === ""
					? Stream.empty
					: channelStream(ChannelId.make(id), (channel) =>
							ChannelHeaderMessage.UpdatedParent({ channel }),
						),
			),
			Subscription.make("members", [props.channelId], ([channelId]) =>
				membersStream(channelId, (members) => ChannelHeaderMessage.UpdatedMembers({ members })),
			),
			Subscription.make("inherited", [props.channelId], ([channelId]) =>
				inheritedLevelStream(channelId, (level) =>
					ChannelHeaderMessage.UpdatedInheritedLevel({ level }),
				),
			),
			Subscription.make("presence", [partner?.userId ?? ""], ([userId]) =>
				userId === ""
					? Stream.empty
					: presenceStream(UserId.make(userId), (presence) =>
							ChannelHeaderMessage.UpdatedPresence({ presence }),
						),
			),
			Subscription.make("customer", [props.channelId], ([channelId]) =>
				customerStream(channelId, (customer) => ChannelHeaderMessage.UpdatedCustomer({ customer })),
			),
			Subscription.make("owner", [ownerId ?? ""], ([userId]) =>
				userId === ""
					? Stream.empty
					: ownerNameStream(UserId.make(userId), (name) =>
							ChannelHeaderMessage.UpdatedOwnerName({ name }),
						),
			),
			Subscription.make("sync", [props.channelId], ([channelId]) =>
				syncStream(channelId, (provider) => ChannelHeaderMessage.UpdatedSync({ provider })),
			),
			// A host without voice calls provides no `VoicePresence`: the header then never shows one.
			Subscription.make("voice", [], () =>
				Stream.unwrap(
					Effect.map(
						Effect.serviceOption(VoicePresence),
						Option.match({
							onNone: () => Stream.empty,
							onSome: (presence) =>
								presence.call.pipe(
									Stream.map((call) => ChannelHeaderMessage.UpdatedVoice({ call })),
								),
						}),
					),
				),
			),
		]
	},
	view: (h, model) => {
		const props = h.props
		const { channel } = model
		const members = model.members ?? []
		const current = currentMemberOf(members, props.userId)
		const isMember = current !== undefined
		const isThread = channel?.type === "thread"
		const isDm = channel !== null && isDmType(channel.type)
		const others = othersOf(members, props.userId)

		const title = titleOf(model, props.userId)
		// HAZEL-GAP(p4-screen-leading, p4-screen-chat-header): today's title leads with the channel icon (with its customer
		// and sync marks) or a DM partner's avatar and presence; a thread has its mark (`titleIcon`).
		// A thread's parent leads its title on the one row, `# general › Thread`; where screens stack
		// the screen drops it, as the back button leads there.
		const crumbs =
			isThread && model.parent !== null && channel?.parentChannelId != null
				? [
						{
							label: model.parent.name,
							href: `/${props.orgSlug}/chat/${channel.parentChannelId}`,
							icon: model.parent.type === "private" ? ("lock" as const) : ("hashtag" as const),
						},
					]
				: undefined

		const bell = (member: HeaderMember, type: string) =>
			h.menu
				.key("bell")
				.label(bellLabelOf(member, type, props.nowMs))
				.entries(
					bellEntries({
						isMuted: isMemberMutedNow(member, props.nowMs),
						level: member.notificationLevel,
						inheritedLevel:
							model.inheritedLevel ??
							(isDmType(type) || type === "thread" ? "all" : "mentions"),
						channelType: type,
					}),
				)
				.trigger(
					h.button
						.label(bellLabelOf(member, type, props.nowMs))
						.icon(isMemberMutedNow(member, props.nowMs) ? "bell-off" : "bell")
						.iconOnly()
						.variant("ghost")
						.size("small"),
				)
				.on("select", ({ id }) => ChannelHeaderMessage.SelectedBellEntry({ id }))

		const unhide =
			isDm && current?.isHidden === true
				? h.button
						.key("unhide")
						.label("Unhide conversation")
						.icon("eye")
						.iconOnly()
						.variant("ghost")
						.size("small")
						.on("press", ChannelHeaderMessage.PressedUnhide())
				: undefined
		const follow =
			channel !== null && !isMember && isThread && model.members !== null
				? h.button
						.key("follow")
						.label("Follow thread")
						.variant("outline")
						.size("small")
						.on("press", ChannelHeaderMessage.PressedFollowThread())
				: undefined
		// In this channel's call the button says so and opens the call view; otherwise it starts one.
		const live = model.voice !== null && model.voice.channelId === props.channelId ? model.voice : null
		const voice =
			live !== null
				? h.button
						.key("voice-live")
						.label(liveCallLabel(live))
						.icon("phone")
						// A phone's bar has no room for the words: the filled button alone marks the call.
						.compactIconOnly()
						.variant("secondary")
						.size("small")
						.on("press", ChannelHeaderMessage.PressedOpenCall())
				: h.tooltip
						.key("voice")
						.label(startCallHint(model.voice))
						.children(
							h.button
								.label(START_CALL)
								.icon("phone")
								.iconOnly()
								.variant("ghost")
								.size("small")
								.on("press", ChannelHeaderMessage.PressedStartCall()),
						)
		// The details panel beside the channel; a phone's bubble opens them from its menu instead.
		const details = h.button
			.key("details")
			.label("Channel details")
			.icon("sidebar-right")
			.iconOnly()
			.variant("ghost")
			.size("small")
			.regularOnly()
			.on("press", ChannelHeaderMessage.PressedDetails())
		const toolbar =
			channel === null
				? []
				: !isMember
					? [follow]
					: [
							voice,
							unhide,
							// A phone's channel menu has the notification choices; a DM's bubble is the person, so
							// its bell stays at every width.
							h.stack.key("bell").regularOnly(!isDm).children(bell(current, channel.type)),
							PinnedMessages(h, { key: channel.id, props: { channelId: channel.id } }),
							isThread || isDm ? null : details,
						]

		const customer = model.customer
		const chip =
			customer === null || channel === null || !isMember || isDm || isThread
				? undefined
				: CustomerCard(h, {
						key: customer.accountId,
						props: {
							customer,
							ownerName: model.ownerName,
							customerHref: `/${props.orgSlug}/customers/${customer.accountId}`,
							queueHref: `/${props.orgSlug}/customers/attention`,
							nowMs: props.nowMs,
						},
					})

		// Where screens stack, Slack's bubble leads the bar in the title's place: a channel's or a
		// thread's opens its menu (`ChannelMenu`), a DM's person their profile.
		const partner = channel === null ? undefined : partnerOf(channel, others)
		const bubble =
			channel === null
				? null
				: partner !== undefined
					? h.item
							.key("bar:person")
							.emphasized(true)
							.title(partner.displayName)
							.leading(
								h.avatar
									.name(partner.displayName)
									.initials(initialsOf(partner.displayName))
									.src(partner.avatarUrl ?? undefined)
									.size("small"),
							)
							.href(
								hrefOf(AppRoute.Profile({ orgSlug: props.orgSlug, userId: partner.userId })),
							)
					: isDm
						? null
						: ChannelMenu(h, {
								key: props.channelId,
								props: {
									orgSlug: props.orgSlug,
									channelId: props.channelId,
									userId: props.userId,
									name: channel.name,
									kind: channel.type,
									icon: channel.icon,
									parentChannelId: channel.parentChannelId,
									members: members.length,
									nowMs: props.nowMs,
								},
							})
		return h.screen
			.barLeading(bubble === null ? null : h.stack.key("bar-lead").compactOnly(true).children(bubble))
			.title(title)
			.surface("page")
			.compactBack()
			.crumbs(crumbs)
			.inlineCrumbs(isThread)
			.titleIcon(isThread ? "thread" : undefined)
			.toolbar(...toolbar)
			.meta(chip)
			.on("back", ChannelHeaderMessage.PressedBack())
			.on("crumb", () => ChannelHeaderMessage.PressedParentCrumb())
	},
})

/** What a host provides: its data instance, the RPC client, and the channel page's own requests. */
export const channelHeaderLayer = (
	data: ClientData["Service"],
	rpc: HazelRpc["Service"],
	page: {
		readonly jumpToMessage: (messageId: MessageId) => Effect.Effect<void>
		readonly pinsHotkey: Stream.Stream<void>
		readonly openDetails: Effect.Effect<void>
	},
) =>
	Layer.mergeAll(
		OpenDetails.layerWith(page.openDetails),
		WriteNotificationChoice.layer,
		UnhideConversation.layer,
		FollowThread.layer,
		pinnedMessagesLayer(page.jumpToMessage, page.pinsHotkey),
	).pipe(Layer.provideMerge(Layer.mergeAll(Layer.succeed(ClientData, data), Layer.succeed(HazelRpc, rpc))))
