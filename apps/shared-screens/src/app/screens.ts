// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The app's screens, one table: each route's tab, its bar's title, and the shared screen it draws
 * from the session. A host draws a route with no `screen` as its fallback (the phone's
 * `FallbackScreen`). Bringing a screen to a host is one entry here; the tabs are one table too.
 */
import type { View } from "@effect/ui"
import type { Hazel } from "@hazel/ui/vocabulary/index"
import type { IconName } from "@hazel/ui/vocabulary/options"
import { Option, Schema } from "effect"
import { InvitePage } from "../auth/pages/invite/InvitePage"
import { JoinPage } from "../auth/pages/join/JoinPage"
import { ChannelDetails } from "../channel-settings/ChannelDetails"
import { ConnectPage } from "../channel-settings/pages/connect/ConnectPage"
import { ChannelIntegrationsPage } from "../channel-settings/pages/integrations/IntegrationsPage"
import { OverviewPage } from "../channel-settings/pages/overview/OverviewPage"
import { HostedChannelSidebar } from "../channel-sidebar/hosted"
import { HostedChannelScreen } from "../chat/hosted"
import { FilesPage } from "../chat/pages/files/FilesPage"
import { MediaPage } from "../chat/pages/files/media/MediaPage"
import { HostedDms } from "../dms/hosted"
import { HostedNotificationsPage } from "../notifications/hosted"
import type { InboxTab } from "../notifications/pages/NotificationsPage"
import { HostedHomePage } from "../org/hosted"
import { moreHrefsOf } from "../org/pages/more/hrefs"
import { AgentsPage } from "../my-settings/pages/agents/AgentsPage"
import { LinkedAccountsPage } from "../my-settings/pages/linked-accounts/LinkedAccountsPage"
import { ProfilePage as MySettingsProfilePage } from "../my-settings/pages/profile/ProfilePage"
import { MorePage } from "../org/pages/more/MorePage"
import { ProfilePage } from "../org/pages/profile/ProfilePage"
import { ChatSyncConnectionPage } from "../settings/pages/chat-sync/connection/ChatSyncConnectionPage"
import { ConnectInvitesPage } from "../settings/pages/connect-invites/ConnectInvitesPage"
import { OverviewPage as CustomersOverviewPage } from "../customers/pages/OverviewPage"
import { CustomerDetailPage } from "../customers/pages/CustomerDetailPage"
import { SelectOrganizationPage } from "../org/pages/select-organization/SelectOrganizationPage"
import { GeneralPage } from "../settings/pages/general/GeneralPage"
import { GroupsPage } from "../settings/pages/groups/GroupsPage"
import { IntegrationPage } from "../settings/pages/integrations/detail/IntegrationPage"
import { InstalledAppsPage } from "../settings/pages/integrations/installed/InstalledAppsPage"
import { IntegrationsPage } from "../settings/pages/integrations/IntegrationsPage"
import { MarketplacePage } from "../settings/pages/integrations/marketplace/MarketplacePage"
import { YourAppsPage } from "../settings/pages/integrations/your-apps/YourAppsPage"
import { InvitationsPage } from "../settings/pages/invitations/InvitationsPage"
import { TeamPage } from "../settings/pages/team/TeamPage"
import { AppRoute, hrefOf, type RouteOf, type RouteTag } from "./route"
import type { Session } from "./session"

/** The phone's tabs: each one's label, icon and root route (the route it opens at). */
export const TABS = [
	{
		id: "home",
		label: "Home",
		icon: "messages",
		root: (orgSlug: string) => AppRoute.ChatIndex({ orgSlug }),
	},
	{
		id: "dms",
		label: "DMs",
		icon: "message-user",
		root: (orgSlug: string) => AppRoute.ChatDms({ orgSlug }),
	},
	{
		id: "activity",
		label: "Activity",
		icon: "bell",
		root: (orgSlug: string) => AppRoute.NotificationsMentions({ orgSlug }),
	},
	{ id: "more", label: "More", icon: "dots", root: (orgSlug: string) => AppRoute.OrgMore({ orgSlug }) },
] as const satisfies ReadonlyArray<{
	readonly id: string
	readonly label: string
	readonly icon: IconName
	readonly root: (orgSlug: string) => AppRoute
}>

export const AppTab = Schema.Literals(["home", "dms", "activity", "more"])
export type AppTab = typeof AppTab.Type

/** What a screen is drawn from: its route, the session, the install, and the clock. */
export interface ScreenInputs<Tag extends RouteTag> {
	readonly route: RouteOf<Tag>
	readonly session: Session
	/** The route's href: the screen's key, so one route is one instance. */
	readonly key: string
	readonly cdnUrl: string
	readonly linkPreviewUrl: string
	/** The install's web app, where shared links point. */
	readonly appOrigin: string
	readonly nowMs: number
}

/**
 * What the registry's screens need from a host, checked here: a screen that needs another service
 * fails to compile until the host's set grows with it.
 */
export type ScreenServices = Requirement<typeof screenParts>[number]

type Requirement<T> = { readonly [K in keyof T]: T[K] extends View.Child<never, infer R> ? R : never }
declare const screenParts: readonly [
	ReturnType<typeof HostedChannelSidebar<never>>,
	ReturnType<typeof HostedDms<never>>,
	ReturnType<typeof HostedNotificationsPage<never>>,
	ReturnType<typeof HostedChannelScreen<never>>,
	ReturnType<typeof MorePage<never>>,
	ReturnType<typeof HostedHomePage<never>>,
	ReturnType<typeof ProfilePage<never>>,
	ReturnType<typeof TeamPage<never>>,
	ReturnType<typeof InvitationsPage<never>>,
	ReturnType<typeof GeneralPage<never>>,
	ReturnType<typeof ChannelDetails<never>>,
	ReturnType<typeof OverviewPage<never>>,
	ReturnType<typeof ConnectPage<never>>,
	ReturnType<typeof FilesPage<never>>,
	ReturnType<typeof MediaPage<never>>,
	ReturnType<typeof MySettingsProfilePage<never>>,
	ReturnType<typeof AgentsPage<never>>,
	ReturnType<typeof LinkedAccountsPage<never>>,
	ReturnType<typeof ChannelIntegrationsPage<never>>,
	ReturnType<typeof GroupsPage<never>>,
	ReturnType<typeof ConnectInvitesPage<never>>,
	ReturnType<typeof ChatSyncConnectionPage<never>>,
	ReturnType<typeof IntegrationsPage<never>>,
	ReturnType<typeof InstalledAppsPage<never>>,
	ReturnType<typeof MarketplacePage<never>>,
	ReturnType<typeof YourAppsPage<never>>,
	ReturnType<typeof IntegrationPage<never>>,
	ReturnType<typeof CustomersOverviewPage<never>>,
	ReturnType<typeof SelectOrganizationPage<never>>,
	ReturnType<typeof InvitePage<never>>,
	ReturnType<typeof JoinPage<never>>,
]

interface Entry<Tag extends RouteTag> {
	/** The tab whose root this route is (it selects that tab instead of pushing). */
	readonly tab?: AppTab
	/** The bar's title (a fallback's, or a framed page's). */
	readonly title?: string
	/**
	 * A page the web frames in its shell (its root is not a `screen`): the host puts it in a screen
	 * with `title`, so the phone's bar names it.
	 */
	readonly framed?: true
	readonly screen?: <Msg>(
		h: Hazel.H<Msg>,
		inputs: ScreenInputs<Tag>,
	) => View.Child<Msg, ScreenServices> | null
}

type Registry = { readonly [Tag in RouteTag]?: Entry<Tag> }

/** The session's organization and user, once known (the phone draws its shell only then). */
const ids = (session: Session) => ({
	organizationId: session.organization?.id,
	userId: session.user?.id,
	orgSlug: session.orgSlug ?? "",
})

/** The install's sign-in, back to `route` after (a signed-out visitor's way in; the phone is signed in). */
const signInOf = (appOrigin: string, route: AppRoute) =>
	`${appOrigin}${hrefOf(AppRoute.SignIn({ redirectUrl: Option.some(hrefOf(route)), error: Option.none() }))}`

/** The host the create-workspace form shows a workspace's URL under: the install's web app's. */
export const shareHostOf = (appOrigin: string) => {
	try {
		return new URL(appOrigin).host.replace(/^app\./, "")
	} catch {
		return appOrigin
	}
}

const inbox =
	<Tag extends RouteTag>(tab: InboxTab): Entry<Tag>["screen"] =>
	(h, { key, session, nowMs }) =>
		HostedNotificationsPage(h, { key, props: { session, tab, nowMs, isMobile: true } })

export const screens: Registry = {
	ChatIndex: {
		tab: "home",
		screen: (h, { key, session }) => {
			const { organizationId, userId, orgSlug } = ids(session)
			if (organizationId === undefined || userId === undefined) return null
			return HostedChannelSidebar(h, {
				key,
				props: {
					organizationId,
					userId,
					orgSlug,
					activeChannelId: null,
					membersActive: false,
					hintDismissed: true,
					paletteKey: null,
					chrome: true,
				},
			})
		},
	},
	ChatDms: {
		tab: "dms",
		title: "DMs",
		screen: (h, { key, session, nowMs }) => {
			const { organizationId, userId, orgSlug } = ids(session)
			if (organizationId === undefined || userId === undefined) return null
			return HostedDms(h, { key, props: { organizationId, userId, orgSlug, nowMs } })
		},
	},
	NotificationsMentions: { tab: "activity", title: "Mentions", framed: true, screen: inbox("mentions") },
	NotificationsUnreads: { title: "Unreads", framed: true, screen: inbox("unreads") },
	NotificationsAll: { title: "All activity", framed: true, screen: inbox("all") },
	// The inbox's former per-source tabs: their rows are all under All now (the web's redirect).
	NotificationsGeneral: { title: "All activity", framed: true, screen: inbox("all") },
	NotificationsThreads: { title: "All activity", framed: true, screen: inbox("all") },
	NotificationsDms: { title: "All activity", framed: true, screen: inbox("all") },
	// More's "Switch workspace": the user's workspaces, listed even when there is one (from inside a
	// workspace, the pick is the user's). Picking one moves the session, and the shell follows.
	SelectOrganization: {
		title: "Workspaces",
		screen: (h, { key, session, appOrigin }) =>
			SelectOrganizationPage(h, {
				key,
				props: {
					session,
					isMobile: true,
					createHref: hrefOf(AppRoute.OnboardingSetupOrganization({ orgId: Option.none() })),
					shareHost: shareHostOf(appOrigin),
					openSingle: false,
				},
			}),
	},
	// An invitation email's link and a workspace's public invite link (`hazelchat:///invite/<token>`).
	Invite: {
		title: "Invitation",
		screen: (h, { key, route, session, appOrigin }) =>
			InvitePage(h, {
				key,
				props: { token: route.token, session, signInHref: signInOf(appOrigin, route) },
			}),
	},
	Join: {
		title: "Join",
		screen: (h, { key, route, session, appOrigin }) =>
			JoinPage(h, {
				key,
				props: { slug: route.slug, session, signInHref: signInOf(appOrigin, route) },
			}),
	},
	ChatChannel: {
		screen: (h, { key, route, session, cdnUrl, linkPreviewUrl, nowMs }) => {
			const { organizationId, userId } = ids(session)
			if (organizationId === undefined || userId === undefined) return null
			return HostedChannelScreen(h, {
				key,
				props: {
					orgSlug: route.orgSlug,
					channelId: route.channelId,
					organizationId,
					userId,
					cdnUrl,
					linkPreviewUrl,
					nowMs,
				},
			})
		},
	},
	OrgMore: {
		tab: "more",
		title: "More",
		screen: (h, { key, route, session }) =>
			MorePage(h, { key, props: { session, hrefs: moreHrefsOf(route.orgSlug) } }),
	},
	// Members (the web's `OrgHome`): pushed under Home, as the web keeps it under Home.
	OrgHome: {
		title: "Members",
		framed: true,
		screen: (h, { key, session }) => HostedHomePage(h, { key, props: { session, isMobile: true } }),
	},
	Profile: {
		title: "Profile",
		framed: true,
		screen: (h, { key, route, session }) =>
			ProfilePage(h, {
				key,
				props: {
					userId: route.userId,
					session,
					editHref: hrefOf(AppRoute.MySettingsProfile({ orgSlug: route.orgSlug })),
				},
			}),
	},
	// Channel settings as a phone's details list, each page pushed (the web's tabs and header).
	ChannelSettings: {
		title: "Details",
		framed: true,
		screen: (h, { key, route }) =>
			ChannelDetails(h, { key, props: { orgSlug: route.orgSlug, channelId: route.channelId } }),
	},
	ChannelSettingsOverview: {
		title: "Overview",
		framed: true,
		screen: (h, { key, route, session }) =>
			OverviewPage(h, {
				key,
				props: {
					channelId: route.channelId,
					session,
					customerHrefPrefix: `${hrefOf(AppRoute.CustomersOverview({ orgSlug: route.orgSlug }))}/`,
				},
			}),
	},
	ChannelSettingsIntegrations: {
		title: "Integrations",
		framed: true,
		screen: (h, { key, route, session, nowMs }) =>
			ChannelIntegrationsPage(h, { key, props: { channelId: route.channelId, session, nowMs } }),
	},
	ChannelSettingsConnect: {
		title: "Connect",
		framed: true,
		screen: (h, { key, route, session, nowMs }) =>
			ConnectPage(h, { key, props: { channelId: route.channelId, session, nowMs } }),
	},
	// A channel's files (the web's Files tab), and All media with its own bar and back.
	ChatFiles: {
		title: "Files",
		framed: true,
		screen: (h, { key, route, cdnUrl }) =>
			FilesPage(h, { key, props: { channelId: route.channelId, orgSlug: route.orgSlug, cdnUrl } }),
	},
	ChatFilesMedia: {
		title: "Media",
		screen: (h, { key, route, cdnUrl }) =>
			MediaPage(h, { key, props: { channelId: route.channelId, orgSlug: route.orgSlug, cdnUrl } }),
	},
	// Customers Overview (PK1), as the web frames it; the other customers pages are desk-first.
	CustomersOverview: {
		title: "Overview",
		framed: true,
		screen: (h, { key, session, nowMs }) =>
			CustomersOverviewPage(h, { key, props: { session, isMobile: true, nowMs } }),
	},
	// One customer (PK5, PK6): its own screen with crumbs; the details stack under the Overview tab.
	CustomerDetail: {
		title: "Customer",
		screen: (h, { key, route, session, nowMs }) =>
			CustomerDetailPage(h, {
				key,
				props: {
					accountId: route.accountId,
					tab: Option.getOrElse(route.tab, () => "overview" as const),
					session,
					isMobile: true,
					nowMs,
				},
			}),
	},
	// Workspace settings (`settings/pages`): the app's data, the clipboard, image uploads.
	SettingsGeneral: {
		title: "Workspace",
		framed: true,
		screen: (h, { key, route, session, appOrigin, nowMs }) =>
			GeneralPage(h, { key, props: { session, orgSlug: route.orgSlug, origin: appOrigin, nowMs } }),
	},
	TeamSettings: {
		title: "Team",
		framed: true,
		screen: (h, { key, session }) => TeamPage(h, { key, props: { session } }),
	},
	SettingsInvitations: {
		title: "Invitations",
		framed: true,
		screen: (h, { key, session, nowMs }) => InvitationsPage(h, { key, props: { session, nowMs } }),
	},
	// My settings (`my-settings/pages`). Appearance and Notifications need the app's theme and sounds,
	// which the phone does not keep yet; Keybinds and Desktop are desktop only.
	MySettingsProfile: {
		title: "Profile",
		framed: true,
		// Keyed by user too: another user starts a fresh form.
		screen: (h, { key, session }) =>
			MySettingsProfilePage(h, { key: `${key}:${session.user?.id ?? ""}`, props: { session } }),
	},
	MySettingsAgents: {
		title: "Agents",
		framed: true,
		screen: (h, { key, nowMs }) => AgentsPage(h, { key, props: { nowMs } }),
	},
	MySettingsLinkedAccounts: {
		title: "Linked accounts",
		framed: true,
		// Keyed by the href, query included: the callback's entry on the phone's stack is its own screen.
		screen: (h, { key, route, session }) =>
			LinkedAccountsPage(h, {
				key,
				props: {
					session,
					callback: {
						connectionStatus: Option.getOrNull(route.connectionStatus),
						provider: Option.getOrNull(route.provider),
						errorCode: Option.getOrNull(route.errorCode),
					},
					href: hrefOf(
						AppRoute.MySettingsLinkedAccounts({
							orgSlug: route.orgSlug,
							connectionStatus: Option.none(),
							provider: Option.none(),
							errorCode: Option.none(),
						}),
					),
				},
			}),
	},
	SettingsGroups: {
		title: "Groups",
		framed: true,
		screen: (h, { key, session }) => GroupsPage(h, { key, props: { session } }),
	},
	// Custom emojis stays the fallback: its upload needs a file picker (`EmojiFiles`), which the phone lacks.
	SettingsConnectInvites: {
		title: "Connect invites",
		framed: true,
		screen: (h, { key, session, nowMs }) => ConnectInvitesPage(h, { key, props: { session, nowMs } }),
	},
	// Chat sync stays a titled fallback: its migration wizard sits in a `dialog`, whose children erase
	// their requirements (`any`), so the phone's services could not be checked against the page.
	SettingsChatSync: { title: "Chat sync" },
	SettingsChatSyncConnection: {
		title: "Connection",
		framed: true,
		screen: (h, { key, route, session }) =>
			ChatSyncConnectionPage(h, { key, props: { connectionId: route.connectionId, session } }),
	},
	SettingsIntegrations: {
		title: "Integrations",
		framed: true,
		screen: (h, { key, route, session }) =>
			IntegrationsPage(h, { key, props: { orgSlug: route.orgSlug, session } }),
	},
	SettingsIntegrationsInstalled: {
		title: "Installed apps",
		framed: true,
		screen: (h, { key, route, session }) =>
			InstalledAppsPage(h, { key, props: { orgSlug: route.orgSlug, session } }),
	},
	SettingsIntegrationsMarketplace: {
		title: "Marketplace",
		framed: true,
		screen: (h, { key, session }) => MarketplacePage(h, { key, props: { session } }),
	},
	SettingsIntegrationsYourApps: {
		title: "Your apps",
		framed: true,
		screen: (h, { key, session }) => YourAppsPage(h, { key, props: { session } }),
	},
	SettingsIntegration: {
		title: "Integration",
		framed: true,
		screen: (h, { key, route, session, nowMs }) =>
			IntegrationPage(h, {
				key,
				props: {
					integrationId: route.integrationId,
					connectionStatus: Option.getOrNull(route.connectionStatus),
					errorCode: Option.getOrNull(route.errorCode),
					session,
					nowMs,
				},
			}),
	},
}

/** A route's entry. */
const entryOf = <Tag extends RouteTag>(route: RouteOf<Tag>): Entry<Tag> | undefined =>
	// SAFETY: `Registry` maps each tag to its own `Entry`, and `route._tag` is `Tag`.
	screens[route._tag as Tag] as Entry<Tag> | undefined

export const tabOf = (route: AppRoute): AppTab | null => entryOf(route)?.tab ?? null
export const titleOf = (route: AppRoute): string => entryOf(route)?.title ?? ""

/** The screen `route` draws, or `null` when it has none (the host's fallback). */
export const screenOf = <Msg>(
	h: Hazel.H<Msg>,
	inputs: Omit<ScreenInputs<RouteTag>, "route" | "key">,
	route: AppRoute,
) => entryOf(route)?.screen?.(h, { ...inputs, route, key: hrefOf(route) }) ?? null

/** The title of the screen a host puts a framed page in (`Entry.framed`), or `null` for none. */
export const frameOf = (route: AppRoute): string | null => {
	const entry = entryOf(route)
	return entry?.framed === true ? (entry.title ?? "") : null
}
