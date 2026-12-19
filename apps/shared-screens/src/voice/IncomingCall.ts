/**
 * Someone calling the user in a direct message: who is calling, Accept and Decline, and a ringtone
 * while it rings. A call rings from the moment its first participant joins the DM's
 * call (synced `voice_participants`, `incoming.ts`) until the user answers or declines it here,
 * joins it anywhere, or `DM_CALL_RING_MS` passes. The phone app rings from a push
 * (`apps/backend/src/worker/objects/user/call-ring.ts`).
 *
 * Keep the in-app card until this call has a visible host window. Restore it if that window goes
 * away before an answer. On a phone the card appears at the top of the page. The ringtone is the host's (`CallHost.ringtone`). Accept opens the DM and joins its
 * call (`JoinVoice`, which `VoiceCall.ts` hears); a call the user is in already is replaced, as a
 * call header's button would.
 */
import { Subscription, UiSchema } from "@effect/ui"
import { type ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Tessera } from "@hazel/ui/vocabulary/index"
import { and, eq, inArray, isNull } from "@tanstack/db"
import { Clock, Duration, Effect, Schema, Stream } from "effect"
import { liveQuery } from "../app/live"
import { JoinVoice, Navigate } from "../app/requests"
import { AppRoute, hrefOf } from "../app/route"
import { fromHost } from "./host"
import { DmCallRow, type RingingCall, retainCallStarts, ringingCallOf } from "./incoming"

export const IncomingCallMessage = UiSchema.TaggedEnum({
	ReceivedRows: { rows: Schema.Array(DmCallRow) },
	TickedClock: { nowMs: Schema.Finite },
	PressedAccept: { key: Schema.String },
	SystemFallback: { key: Schema.String, allowed: Schema.Boolean },
	VerifiedFallback: { key: Schema.String, request: Schema.Finite, allowed: Schema.Boolean },
	WindowChanged: { key: Schema.String, visible: Schema.Boolean },
	PressedDecline: { key: Schema.String },
})
export type IncomingCallMessage = typeof IncomingCallMessage.Type

const M = IncomingCallMessage
type H = Tessera.H<IncomingCallMessage>

const IncomingCallModel = Schema.Struct({
	rows: Schema.Array(DmCallRow),
	nowMs: Schema.Finite,
	request: Schema.Finite,
	pending: Schema.NullOr(Schema.Struct({ key: Schema.String, accept: Schema.Boolean })),
	windowKey: Schema.NullOr(Schema.String),
	inlineKey: Schema.NullOr(Schema.String),
	/** Calls answered or declined here never ring again. */
	handled: Schema.Array(Schema.String),
})
type IncomingCallModel = typeof IncomingCallModel.Type

const IncomingCallProps = Schema.Struct({
	organizationId: OrganizationId,
	userId: UserId,
	orgSlug: Schema.String,
	soundEnabled: Schema.Boolean,
	soundVolume: Schema.Finite,
	/** The system owns ringing (e.g. phone CallKit). Desktop readiness is per call. */
	ringsElsewhere: Schema.Boolean,
})

/** The handled list keeps its newest few: a key only matters while its call could still ring. */
const MAX_HANDLED = 20

const ringingOf = (model: IncomingCallModel, userId: UserId): RingingCall | null =>
	ringingCallOf({ rows: model.rows, userId, nowMs: model.nowMs, handled: model.handled })

const subtitleOf = (call: RingingCall) =>
	call.groupName === null ? "Incoming call…" : `Incoming call in ${call.groupName}…`

interface ParticipantRow {
	readonly participant: {
		channelId: ChannelId
		userId: UserId
		joinedAt: Date | string
		callOrigin?: { joinedAt: number } | null
	}
	readonly channel: { type: string; name: string }
	readonly user: { firstName: string; lastName: string; avatarUrl?: string | null }
}

/** Everyone in a call of one of the user's DMs in this org, as the ring reads them. */
const dmCallRows = (organizationId: OrganizationId, userId: UserId) =>
	liveQuery<ParticipantRow, IncomingCallMessage>(
		({ collections }) =>
			(q) =>
				q
					.from({ participant: collections.voiceParticipantCollection })
					.innerJoin({ channel: collections.channelCollection }, ({ participant, channel }) =>
						eq(channel.id, participant.channelId),
					)
					.innerJoin({ member: collections.channelMemberCollection }, ({ participant, member }) =>
						eq(member.channelId, participant.channelId),
					)
					.innerJoin({ user: collections.userCollection }, ({ participant, user }) =>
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
					callStartedAtMs: participant.callOrigin?.joinedAt,
				})),
			}),
	)

const card = (h: H, call: RingingCall) =>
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
					.size("regular")
					.on("press", M.PressedDecline({ key: call.key })),
				h.button
					.key("accept")
					.label("Accept")
					.icon("phone")
					.iconOnly()
					.variant("primary")
					.size("regular")
					.on("press", M.PressedAccept({ key: call.key })),
			),
	)

export const incomingCallWithRows = <R>(
	rowsFor: (organizationId: OrganizationId, userId: UserId) => Stream.Stream<IncomingCallMessage, never, R>,
) =>
	Tessera.component({
		name: "IncomingCall",
		props: IncomingCallProps,
		model: IncomingCallModel,
		message: IncomingCallMessage,
		restore: false,
	}).make({
		init: () => ({
			request: 0,
			pending: null,
			rows: [],
			nowMs: Date.now(),
			handled: [],
			windowKey: null,
			inlineKey: null,
		}),
		update: ($, message) => {
			const live = (key: string) => ringingOf($.model, $.props.userId)?.key === key
			const current = (key: string) =>
				live(key) && (!$.props.ringsElsewhere || $.model.inlineKey === key)
			const handle = (call: RingingCall, accept: boolean) => {
				const { key, channelId } = call
				const handled = $.evolve({
					pending: () => null,
					windowKey: () => null,
					inlineKey: () => null,
					handled: (handled) => [...handled.filter((k) => k !== key), key].slice(-MAX_HANDLED),
				})
				return accept
					? handled.run(
							Navigate.make({
								href: hrefOf(AppRoute.ChatChannel({ orgSlug: $.props.orgSlug, channelId })),
								replace: false,
							}),
							JoinVoice.make({ channelId, name: call.title }),
						)
					: handled
			}
			const press = (key: string, accept: boolean) => {
				const call = ringingOf($.model, $.props.userId)
				if (!call || !current(key) || $.model.pending) return $
				if (!$.props.ringsElsewhere) return handle(call, accept)
				// A poll authorizes showing the card only. Native cancellation
				// may have arrived in the interval before the press.
				return $.evolve({ request: (n) => n + 1, pending: () => ({ key, accept }) })
			}
			const refresh = (rows: readonly DmCallRow[], nowMs: number) => {
				const selected = ringingOf({ ...$.model, rows, nowMs }, $.props.userId)?.key
				return $.evolve({
					rows: () => rows,
					nowMs: () => nowMs,
					pending: (pending) => (pending?.key === selected ? pending : null),
					inlineKey: (key) => (key === selected ? key : null),
					windowKey: (key) => (key === selected ? key : null),
				})
			}
			return IncomingCallMessage.match(message, {
				SystemFallback: ({ key, allowed }) =>
					$.props.ringsElsewhere && live(key) && allowed !== ($.model.inlineKey === key)
						? $.evolve({
								inlineKey: () => (allowed ? key : null),
								pending: (p) => (allowed ? p : null),
							})
						: $,
				VerifiedFallback: ({ key, request, allowed }) => {
					const pending = $.model.pending
					const call = ringingOf($.model, $.props.userId)
					if (
						!pending ||
						pending.key !== key ||
						$.model.request !== request ||
						!$.props.ringsElsewhere ||
						!call ||
						!current(key)
					)
						return $
					return allowed
						? handle(call, pending.accept)
						: $.evolve({ pending: () => null, inlineKey: () => null })
				},
				WindowChanged: ({ key, visible }) =>
					current(key) ? $.evolve({ windowKey: () => (visible ? key : null) }) : $,
				ReceivedRows: ({ rows }) => refresh(retainCallStarts($.model.rows, rows), $.model.nowMs),
				TickedClock: ({ nowMs }) => refresh($.model.rows, nowMs),
				PressedDecline: ({ key }) => press(key, false),
				PressedAccept: ({ key }) => press(key, true),
			})
		},
		subscriptions: ({ model, props }) => {
			const call = ringingOf(model, props.userId)
			const ringKey = call?.key ?? ""
			const volume = props.soundEnabled ? props.soundVolume : 0
			const eligible = () =>
				fromHost((host) =>
					Stream.fromEffect(
						call
							? (host.canOfferAnswer?.(call.channelId, call.startedAtMs) ??
									Effect.succeed(false))
							: Effect.succeed(false),
					),
				)
			return [
				Subscription.make(
					"verify",
					[props.ringsElsewhere && model.pending?.key === ringKey ? model.request : 0],
					([request]) =>
						request === 0
							? Stream.empty
							: eligible().pipe(
									Stream.map((allowed) =>
										M.VerifiedFallback({ key: ringKey, request, allowed }),
									),
								),
				),
				Subscription.make("calls", [props.organizationId, props.userId], ([organizationId, userId]) =>
					rowsFor(organizationId, userId),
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
					key === "" ? Stream.empty : fromHost((host) => host.ringtone(level)),
				),
				// The host's own window for the ring, where it has one (opened while it rings, closed after).
				Subscription.make("popup", [ringKey], ([key]) =>
					key === "" || call === null
						? Stream.empty
						: props.ringsElsewhere
							? Stream.tick(Duration.millis(500)).pipe(
									Stream.flatMap(eligible),
									Stream.map((allowed): IncomingCallMessage =>
										M.SystemFallback({ key, allowed }),
									),
								)
							: fromHost((host) =>
									host.ringWindow({
										caller: call.callerName,
										subtitle: subtitleOf(call),
										avatarUrl: call.callerAvatarUrl,
									}),
								).pipe(
									Stream.map((action): IncomingCallMessage =>
										action === "ready" || action === "fallback"
											? M.WindowChanged({ key, visible: action === "ready" })
											: action === "accept"
												? M.PressedAccept({ key })
												: M.PressedDecline({ key }),
									),
								),
				),
			]
		},
		view: (h, model) => {
			const call = ringingOf(model, h.props.userId)
			// The host rings in its own window; nothing here then.
			if (
				call === null ||
				(h.props.ringsElsewhere && model.inlineKey !== call.key) ||
				model.windowKey === call.key
			)
				return h.stack
			return card(h, call)
		},
	})

export const IncomingCall = incomingCallWithRows(dmCallRows)
