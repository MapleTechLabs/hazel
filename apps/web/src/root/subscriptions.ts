/**
 * The shell's Subscriptions: the session's facts, the organization and member queries, the
 * viewport, the clock, the keys, the notification sinks, the desktop menu, and the shell's data
 * (the user's organizations, the member's unread notifications, the channel data, presence and
 * desktop updates).
 */
import { Router, Subscription } from "@effect/ui"
import type { NotificationId } from "@hazel/schema"
import { ChannelId, OrganizationId, OrganizationMemberId, UserId } from "@hazel/schema"
import { and, eq, isNull } from "@tanstack/db"
import { Clock, Duration, Option, Schema, Stream } from "effect"
import { streamFromMediaQuery } from "~/lib/dom-streams"
import {
	notificationCollection,
	organizationCollection,
	organizationMemberCollection,
} from "~/db/collections"
import { appOrgSourcesSettled, syncSession } from "~/db/sync-manager"
import { SESSION_REJECTED_EVENT } from "~/lib/access-token"
import { wireNotificationSinks } from "../app/notification-sinks"
import { SoundSettings } from "../notification-sound"
import { REMEMBERED_USER_KEY } from "../app/remembered-user"
import { liveQueryStream } from "../data/live-query"
import { LayoutKeys, layoutHotkeys, layoutKeysOf } from "../overlay/hotkeys"
import { isMentionReason } from "../platform/badge"
import { desktopMenuItems } from "../platform/desktop-menu"
import * as PresenceSubscription from "../platform/presence/subscription"
import * as Updates from "../platform/updates"
import { chatChannelIdOf, isChatRoute, orgSectionOf, orgSlugOf } from "../route"
import type { Member, Organization } from "../session"
import * as ChannelData from "../shell/channels-sidebar"
import * as Notifications from "../shell/notifications"
import * as Bus from "./bus"
import {
	type AppModel,
	currentUserOf,
	isOverlayOpenOf,
	isShellReady,
	keysOf,
	memberOf,
	organizationOf,
} from "./logic"
import { AppMessage } from "./message"
import { MOBILE_QUERY } from "./viewport"
import { AppRoutes } from "./routes"
import { authOf } from "./state"

/** How often the clock ticks (legacy `presenceNowSignal` and the sidebar's presence dots). */
const CLOCK_INTERVAL = Duration.seconds(30)

/** Subscription keys are primitives: the settings and the keys go through them as JSON. */
const decodeSoundSettings = Schema.decodeUnknownOption(Schema.fromJsonString(SoundSettings))
const decodeLayoutKeys = Schema.decodeUnknownOption(Schema.fromJsonString(LayoutKeys))

const MAX_RECENT_NOTIFICATIONS = 250

interface OrgRow {
	readonly org: {
		readonly id: OrganizationId
		readonly name: string
		readonly slug?: string | null
		readonly logoUrl?: string | null
	}
}

const mediaQuery = streamFromMediaQuery

/** A part's Subscription, its messages wrapped in the shell's. */
const mapSubscription = <A, B>(
	entry: Subscription.Subscription<A>,
	f: (a: A) => B,
): Subscription.Subscription<B> => ({
	...entry,
	stream: Stream.map(entry.stream, f),
})

export const subscriptions = ({ model }: { readonly model: AppModel }) => {
	const user = currentUserOf(model)
	const userId = user?.id ?? null
	const isSignedIn = authOf(model.session) === "SignedIn"
	const orgSlug = orgSlugOf(model.route) ?? null
	const organizationId = organizationOf(model)?.id ?? null
	const memberId = memberOf(model)?.id ?? null
	const isOverlayOpen = isOverlayOpenOf(model)
	return [
		Router.subscription(AppRoutes, model.route, (route) => AppMessage.ChangedRoute({ route })),
		Subscription.make("systemTheme", [], () =>
			mediaQuery("(prefers-color-scheme: dark)").pipe(
				Stream.map((isDark) => AppMessage.ChangedSystemTheme({ theme: isDark ? "dark" : "light" })),
			),
		),
		// The phone layout's viewport (`MOBILE_QUERY`, in rem as the size class).
		Subscription.make("viewport", [], () =>
			mediaQuery(MOBILE_QUERY).pipe(Stream.map((isMobile) => AppMessage.ChangedViewport({ isMobile }))),
		),
		// The one wall clock (presence staleness, status expiry), ticking only while the org shell shows.
		Subscription.make("clock", [isShellReady(model)], ([isTicking]) =>
			isTicking
				? Stream.concat(Stream.succeed(undefined), Stream.tick(CLOCK_INTERVAL)).pipe(
						Stream.mapEffect(() => Clock.currentTimeMillis),
						Stream.map((nowMs) => AppMessage.TickedClock({ nowMs })),
					)
				: Stream.empty,
		),
		// The sync sources of the signed-in user (`core/db/sync-manager.ts`), once `user.me` answered.
		Subscription.make("sync", [userId], ([id]) =>
			id === null ? Stream.empty : syncSession(UserId.make(id)).pipe(Stream.drain),
		),
		// Every source retries a refused token at once; one session check covers them all.
		Subscription.make("sessionRejected", [isSignedIn], ([signedIn]) =>
			signedIn
				? Stream.fromEventListener(window, SESSION_REJECTED_EVENT).pipe(
						Stream.throttle({
							cost: () => 1,
							units: 1,
							duration: Duration.seconds(30),
							strategy: "enforce",
						}),
						Stream.map(() => AppMessage.RejectedSession()),
					)
				: Stream.empty,
		),
		// Another tab forgot the remembered user: this one checks the session and asks whose it is now.
		Subscription.make("sessionEndedElsewhere", [isSignedIn], ([signedIn]) =>
			signedIn
				? Stream.fromEventListener<StorageEvent>(window, "storage").pipe(
						Stream.filter(
							(event) => event.key === REMEMBERED_USER_KEY && event.newValue === null,
						),
						Stream.flatMap(() =>
							Stream.make(AppMessage.RejectedSession(), AppMessage.PressedRetryCurrentUser()),
						),
					)
				: Stream.empty,
		),
		// `useOrganization()`: the org named by the route's slug.
		Subscription.make("organization", [orgSlug], ([slug]) =>
			slug === null
				? Stream.empty
				: liveQueryStream<Organization, AppMessage>(
						(q) =>
							q
								.from({ org: organizationCollection })
								.where(({ org }) => eq(org.slug, slug))
								.orderBy(({ org }) => org.createdAt, "asc")
								.findOne(),
						(rows) => {
							const org = rows[0]
							return AppMessage.UpdatedOrganization({
								orgSlug: slug,
								organization: org
									? {
											id: org.id,
											name: org.name,
											slug: org.slug ?? null,
											logoUrl: org.logoUrl ?? null,
										}
									: null,
							})
						},
						{
							onStalled: () => AppMessage.StalledOrganization({ orgSlug: slug }),
							// The org sources start as last load's set: an org joined since is missing
							// until its own source answers, not "not found".
							holdEmptyUntil: appOrgSourcesSettled,
						},
					),
		),
		// `usePermission()` / `useOrganizationMember()`: the user's row in that org.
		Subscription.make("member", [organizationId, userId], ([orgId, id]) =>
			orgId === null || id === null
				? Stream.empty
				: liveQueryStream<Member, AppMessage>(
						(q) =>
							q
								.from({ m: organizationMemberCollection })
								.where(({ m }) => eq(m.organizationId, orgId))
								.where(({ m }) => eq(m.userId, id))
								.findOne(),
						(rows) => {
							const member = rows[0]
							return AppMessage.UpdatedMember({
								organizationId: OrganizationId.make(orgId),
								member: member ? { id: member.id, role: member.role } : null,
							})
						},
					),
		),
		// `NotificationSoundProvider` in `$orgSlug/layout.tsx`: sound and native notification sinks.
		Subscription.make(
			"notificationSinks",
			[
				orgSlug === null ? null : userId,
				JSON.stringify(model.soundSettings),
				chatChannelIdOf(model.route),
				model.sessionStartMs,
			],
			([id, json, currentChannelId, sessionStartMs]) =>
				id === null
					? Stream.empty
					: Option.match(decodeSoundSettings(json), {
							onNone: () => Stream.empty,
							onSome: (settings) =>
								wireNotificationSinks({
									userId: UserId.make(id),
									settings,
									currentChannelId:
										currentChannelId === null ? null : ChannelId.make(currentChannelId),
									sessionStartMs,
								}),
						}),
		),
		// Every unread notification of the user, in any organization: the badges' mention count.
		Subscription.make("unreadMentions", [userId], ([id]) =>
			id === null
				? Stream.empty
				: liveQueryStream<
						{ readonly id: NotificationId; readonly reason: string | null },
						AppMessage
					>(
						(q) =>
							q
								.from({ notification: notificationCollection })
								.where(({ notification }) => isNull(notification.readAt)),
						(rows) =>
							AppMessage.UpdatedUnreadMentions({
								ids: rows.filter((row) => isMentionReason(row.reason)).map((row) => row.id),
							}),
					),
		),
		// The provider's `recentNotifications` query, for the membership in the route's organization.
		Subscription.make("recentNotifications", [memberId], ([id]) =>
			id === null
				? Stream.empty
				: liveQueryStream<{ readonly id: NotificationId }, AppMessage>(
						(q) =>
							q
								.from({ notification: notificationCollection })
								.where(({ notification }) =>
									eq(notification.memberId, OrganizationMemberId.make(id)),
								)
								.orderBy(({ notification }) => notification.createdAt, "desc")
								.limit(MAX_RECENT_NOTIFICATIONS),
						(rows) => AppMessage.UpdatedRecentNotifications({ ids: rows.map((row) => row.id) }),
					),
		),
		// `$orgSlug/layout.tsx` hotkeys: only inside the signed-in org shell.
		Subscription.make(
			"layoutHotkeys",
			[
				isSignedIn && orgSlug !== null,
				isChatRoute(model.route) && !isOverlayOpen,
				isOverlayOpen,
				JSON.stringify(layoutKeysOf(keysOf(model))),
			],
			([isEnabled, isChannelNavigationEnabled, overlayOpen, keys]) =>
				isEnabled
					? Option.match(decodeLayoutKeys(keys), {
							onNone: () => Stream.empty,
							onSome: (layoutKeys) =>
								layoutHotkeys(
									(actionId) => AppMessage.PressedHotkey({ actionId }),
									layoutKeys,
									{
										isChannelNavigationEnabled,
										isOverlayOpen: overlayOpen,
									},
								),
						})
					: Stream.empty,
		),
		Subscription.make("desktopMenu", [], () =>
			desktopMenuItems.pipe(Stream.map((item) => AppMessage.PressedDesktopMenuItem({ item }))),
		),
		// Native pages' requests (`commands.ts` sends them on the bus), and Activity's "Mark all as read".
		Subscription.make("appRequests", [], () =>
			Bus.events.pipe(
				Stream.map((event) =>
					event._tag === "AppRequest"
						? AppMessage.ReceivedAppRequest({ request: event.request })
						: AppMessage.PressedMarkAllRead(),
				),
			),
		),
		// `SwitchServerMenu`: every organization the user belongs to, oldest membership first.
		Subscription.make("userOrganizations", [userId], ([id]) =>
			id === null
				? Stream.empty
				: liveQueryStream<OrgRow, AppMessage>(
						(q) =>
							q
								.from({ member: organizationMemberCollection })
								.innerJoin({ org: organizationCollection }, ({ member, org }) =>
									eq(member.organizationId, org.id),
								)
								.where(({ member }) => eq(member.userId, UserId.make(id)))
								.orderBy(({ member }) => member.createdAt, "asc"),
						(rows) =>
							AppMessage.UpdatedUserOrganizations({
								organizations: rows.map(({ org }) => ({
									id: org.id,
									name: org.name,
									slug: org.slug ?? null,
									logoUrl: org.logoUrl ?? null,
								})),
							}),
					),
		),
		// `useUnreadNotificationCount`, with ids: the bell badge and "Mark all as read".
		Subscription.make("memberUnreadNotifications", [memberId], ([id]) =>
			id === null
				? Stream.empty
				: liveQueryStream<
						{ readonly id: NotificationId; readonly reason: string | null },
						AppMessage
					>(
						(q) =>
							q
								.from({ notification: notificationCollection })
								.where(({ notification }) =>
									and(
										eq(notification.memberId, OrganizationMemberId.make(id)),
										isNull(notification.readAt),
									),
								),
						(rows) =>
							AppMessage.GotNotificationsMessage({
								message: Notifications.Message.UpdatedUnreadNotifications({
									ids: rows.map((row) => row.id),
									mentionIds: rows
										.filter((row) => isMentionReason(row.reason))
										.map((row) => row.id),
								}),
							}),
					),
		),
		// The organization's channel data: the badge's unread channels on every page, the rest in chat.
		...ChannelData.subscriptions(model.channelData, orgSectionOf(model.route) === "Chat").map((entry) =>
			mapSubscription(entry, (message) => AppMessage.GotChannelDataMessage({ message })),
		),
		// `PresenceProvider` runs inside the loaded `$orgSlug` layout, once `user.me` answered.
		...PresenceSubscription.subscriptions({
			model: model.presence,
			userId: isShellReady(model) ? (user?.id ?? null) : null,
			activeChannelId: isShellReady(model) ? chatChannelIdOf(model.route) : null,
		}).map((entry) => mapSubscription(entry, (message) => AppMessage.GotPresenceMessage({ message }))),
		...Updates.subscriptions(model.desktopUpdate).map((entry) =>
			mapSubscription(entry, (message) => AppMessage.GotUpdatesMessage({ message })),
		),
	]
}
