// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * Someone calling the user in a direct message: who is calling, Accept and Decline, and a ringtone
 * (`ringtone.ts`) while it rings. A call rings from the moment its first participant joins the DM's
 * call (synced `voice_participants`, `incoming.ts`) until the user answers or declines it here,
 * joins it anywhere, or `DM_CALL_RING_MS` passes. The phone app rings from a push
 * (`apps/backend/src/worker/objects/user/call-ring.ts`).
 *
 * In the desktop app the ring is a window of its own, over every other app (`platform/call-popup.ts`);
 * in a browser it is a card over the page, at the top on a phone. Accept opens the DM and joins its
 * call (`JoinVoice`, which `VoiceCall.ts` hears); a call the user is in already is replaced, as a
 * call header's button would.
 */
import { Subscription, UiSchema } from "@effect/ui"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { JoinVoice, Navigate } from "@hazel/shared-screens/app/requests"
import { ChannelId as ChannelIdSchema } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { and, eq, inArray, isNull } from "@tanstack/db"
import { Clock, Duration, Effect, Schema, Stream } from "effect"
import {
	channelCollection,
	channelMemberCollection,
	userCollection,
	voiceParticipantCollection,
} from "~/db/collections"
import { liveQueryStream } from "../data/live-query"
import { callPopupActions, canShowCallPopup } from "../platform/call-popup"
import { AppRoute, hrefOf } from "../route"
import { DmCallRow, type RingingCall, ringingCallOf } from "./incoming"
import { startRingtone } from "./ringtone"

export const IncomingCallMessage = UiSchema.TaggedEnum({
	ReceivedRows: { rows: Schema.Array(DmCallRow) },
	TickedClock: { nowMs: Schema.Finite },
	PressedAccept: { key: Schema.String },
	PressedDecline: { key: Schema.String },
})
export type IncomingCallMessage = typeof IncomingCallMessage.Type

const M = IncomingCallMessage
type H = Hazel.H<IncomingCallMessage>

const IncomingCallModel = Schema.Struct({
	rows: Schema.Array(DmCallRow),
	nowMs: Schema.Finite,
	/** Calls answered or declined here (`callKeyOf`): they never ring again. */
	handled: Schema.Array(Schema.String),
})
type IncomingCallModel = typeof IncomingCallModel.Type

const IncomingCallProps = Schema.Struct({
	organizationId: Schema.String,
	userId: Schema.String,
	orgSlug: Schema.String,
	soundEnabled: Schema.Boolean,
	soundVolume: Schema.Finite,
	/** The phone layout: the card spans the top of the screen. */
	isMobile: Schema.Boolean,
})

/** The handled list keeps its newest few: a key only matters while its call could still ring. */
const MAX_HANDLED = 20

const ringingOf = (model: IncomingCallModel, userId: string): RingingCall | null =>
	ringingCallOf({ rows: model.rows, userId, nowMs: model.nowMs, handled: model.handled })

const subtitleOf = (call: RingingCall) =>
	call.groupName === null ? "Incoming call…" : `Incoming call in ${call.groupName}…`

interface ParticipantRow {
	readonly participant: { channelId: ChannelId; userId: UserId; joinedAt: Date | string }
	readonly channel: { type: string; name: string }
	readonly user: { firstName: string; lastName: string; avatarUrl?: string | null }
}

/** Everyone in a call of one of the user's DMs in this org, as the ring reads them. */
const dmCallRows = (organizationId: OrganizationId, userId: UserId) =>
	liveQueryStream<ParticipantRow, IncomingCallMessage>(
		(q) =>
			q
				.from({ participant: voiceParticipantCollection })
				.innerJoin({ channel: channelCollection }, ({ participant, channel }) =>
					eq(channel.id, participant.channelId),
				)
				.innerJoin({ member: channelMemberCollection }, ({ participant, member }) =>
					eq(member.channelId, participant.channelId),
				)
				.innerJoin({ user: userCollection }, ({ participant, user }) =>
					eq(user.id, participant.userId),
				)
				.where(({ channel, member }) =>
					and(
						eq(channel.organizationId, organizationId),
						isNull(channel.deletedAt),
						inArray(channel.type, ["single", "direct"]),
						eq(member.userId, userId),
						isNull(member.deletedAt),
					),
				)
				.select(({ participant, channel, user }) => ({ participant, channel, user })),
		(rows) =>
			M.ReceivedRows({
				rows: rows.map(({ participant, channel, user }) => ({
					channelId: participant.channelId,
					channelType: channel.type,
					channelName: channel.name,
					userId: participant.userId,
					name: `${user.firstName} ${user.lastName}`.trim() || "Someone",
					avatarUrl: user.avatarUrl ?? null,
					joinedAtMs: new Date(participant.joinedAt).getTime(),
				})),
			}),
	)

/** The ringtone, for as long as the stream runs. */
const ringing = (volume: number): Stream.Stream<never> =>
	Stream.callback<never>(() =>
		Effect.acquireRelease(
			Effect.sync(() => startRingtone(volume)),
			(stop) => Effect.sync(stop),
		).pipe(Effect.andThen(Effect.never)),
	)

const card = (h: H, call: RingingCall, isMobile: boolean) =>
	h.frame.surface("inset").children(
		h.stack
			.key("ring")
			.axis("horizontal")
			.density("compact")
			.align("center")
			.children(
				h.avatar
					.key("caller")
					.name(call.callerName)
					.src(call.callerAvatarUrl ?? undefined)
					.size("regular"),
				h.stack
					.key("who")
					.density("tight")
					.children(
						h.text.key("name").role("title").truncate().children(call.callerName),
						h.text
							.key("what")
							.role("caption")
							.tone("muted")
							.truncate()
							.children(subtitleOf(call)),
					),
				h.spacer,
				h.button
					.key("decline")
					.label("Decline")
					.icon("phone-down")
					.iconOnly()
					.variant("danger")
					.size(isMobile ? "regular" : "small")
					.on("press", M.PressedDecline({ key: call.key })),
				h.button
					.key("accept")
					.label("Accept")
					.icon("phone")
					.iconOnly()
					.variant("primary")
					.size(isMobile ? "regular" : "small")
					.on("press", M.PressedAccept({ key: call.key })),
			),
	)

export const IncomingCall = Hazel.component({
	name: "IncomingCall",
	props: IncomingCallProps,
	model: IncomingCallModel,
	message: IncomingCallMessage,
	restore: false,
}).make({
	init: () => ({ rows: [], nowMs: Date.now(), handled: [] }),
	update: ($, message) => {
		const handle = (key: string) =>
			$.evolve({ handled: (handled) => [...handled.filter((k) => k !== key), key].slice(-MAX_HANDLED) })
		return IncomingCallMessage.match(message, {
			ReceivedRows: ({ rows }) => $.evolve({ rows: () => rows }),
			TickedClock: ({ nowMs }) => $.evolve({ nowMs: () => nowMs }),
			PressedDecline: ({ key }) => handle(key),
			PressedAccept: ({ key }) => {
				const call = ringingOf($.model, $.props.userId)
				if (call === null || call.key !== key) return handle(key)
				const channelId = ChannelIdSchema.make(call.channelId)
				return handle(key).run(
					Navigate.make({
						href: hrefOf(AppRoute.ChatChannel({ orgSlug: $.props.orgSlug, channelId })),
						replace: false,
					}),
					JoinVoice.make({ channelId, name: call.title }),
				)
			},
		})
	},
	subscriptions: ({ model, props }) => {
		const call = ringingOf(model, props.userId)
		const ringKey = call?.key ?? ""
		const volume = props.soundEnabled ? props.soundVolume : 0
		return [
			Subscription.make("calls", [props.organizationId, props.userId], ([organizationId, userId]) =>
				dmCallRows(organizationId as OrganizationId, userId as UserId),
			),
			// The clock runs only while some DM has a call (each second, so a ring ends on time).
			Subscription.make("clock", [model.rows.length > 0], ([hasCalls]) =>
				hasCalls
					? Stream.concat(Stream.succeed(undefined), Stream.tick(Duration.seconds(1))).pipe(
							Stream.mapEffect(() => Clock.currentTimeMillis),
							Stream.map((nowMs) => M.TickedClock({ nowMs })),
						)
					: Stream.empty,
			),
			Subscription.make("ringtone", [ringKey, volume], ([key, level]) =>
				key === "" ? Stream.empty : ringing(level),
			),
			// The desktop app's own window for the ring (opened while it rings, closed after).
			Subscription.make("popup", [ringKey], ([key]) =>
				key === "" || call === null
					? Stream.empty
					: callPopupActions({
							caller: call.callerName,
							subtitle: subtitleOf(call),
							avatarUrl: call.callerAvatarUrl,
						}).pipe(
							Stream.map((action) =>
								action === "accept" ? M.PressedAccept({ key }) : M.PressedDecline({ key }),
							),
						),
			),
		]
	},
	view: (h, model) => {
		const call = ringingOf(model, h.props.userId)
		// The desktop app rings in its own window; nothing here then.
		if (call === null || canShowCallPopup()) return h.stack
		return card(h, call, h.props.isMobile)
	},
})
