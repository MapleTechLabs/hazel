// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The app's routes, one table for every host: each route's page (`./pages`) and its props, and on
 * the phone its tab and bar title. The web's frame and the phone's stacks both draw from here; a
 * host only says how it loads each page (`PageTable`). Every route has an entry, so a new route
 * fails to compile until it says what it draws everywhere.
 */
import type { IconName } from "@hazel/ui/vocabulary/options"
import { Option, Schema } from "effect"
import { agentRequestOf, installRequestOf } from "../auth/consent-requests"
import { safeReturnTo } from "../auth/return-to"
import { moreHrefsOf } from "../org/pages/more/hrefs"
import { type PageCall, pageCall } from "./pages"
import type { SoundSettings, ThemePreference } from "./requests"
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

/**
 * How the host shows pages: `stack` pushes each on a navigation stack (the phone, which has its
 * own lists for a channel's settings and files); `frame` draws one at a time in the app's frame
 * (the web and the desktop app).
 */
export type Shell = "stack" | "frame"

/** The install the app runs against, and what the build allows. */
export const Install = Schema.Struct({
	cdnUrl: Schema.String,
	linkPreviewUrl: Schema.String,
	/** The web app's origin, where shared links point and workspaces live. */
	appOrigin: Schema.String,
	/** The API's origin (a source's webhook endpoint lives there). */
	apiUrl: Schema.String,
	/** A production build: debug pages send the visitor on. */
	production: Schema.Boolean,
	/** A dev build offers demo data to an empty customers org. */
	canSeedDemo: Schema.Boolean,
})
export type Install = typeof Install.Type

/** What a route's page is drawn from: its route, the session, the host, and the app's own state. */
export interface PageInputs<Tag extends RouteTag = RouteTag> {
	readonly route: RouteOf<Tag>
	readonly session: Session
	readonly shell: Shell
	/** A phone-sized layout (always on the phone; the web's narrow breakpoint). */
	readonly isMobile: boolean
	readonly nowMs: number
	readonly install: Install
	/** The app's theme and notification sounds, which my settings change through the app. */
	readonly theme: ThemePreference
	readonly soundSettings: SoundSettings
}

interface Entry<Tag extends RouteTag> {
	/** The tab whose root this route is (it selects that tab instead of pushing). */
	readonly tab?: AppTab
	/** The phone's bar title for the route. */
	readonly title?: string
	/**
	 * A page with no bar of its own (the web frames it in its shell): the phone puts it in a screen
	 * titled `title`, so the bar names it.
	 */
	readonly framed?: true
	/** The page, or `null` while what it needs is not known yet (the session's organization). */
	readonly page: (inputs: PageInputs<Tag>) => PageCall | null
}

type Registry = { readonly [Tag in RouteTag]: Entry<Tag> }

/** A page's inputs without its route (`RouteOf` makes `PageInputs` invariant in its tag). */
type Base = Omit<PageInputs, "route">

/** The host the create-workspace form shows a workspace's URL under: the web app's. */
export const shareHostOf = (appOrigin: string) => {
	try {
		return new URL(appOrigin).host
	} catch {
		return appOrigin
	}
}

/** Sign in, then back to `route`: in the app on the web, on the install's web app from the phone. */
const signInOf = ({ shell, install }: Base, route: AppRoute) => {
	const href = hrefOf(AppRoute.SignIn({ redirectUrl: Option.some(hrefOf(route)), error: Option.none() }))
	return shell === "stack" ? `${install.appOrigin}${href}` : href
}

/** Where a signed-in visitor starts: the workspace's chat list, or their workspaces while it has no slug. */
const homeOf = (session: Session) =>
	hrefOf(
		session.orgSlug === null
			? AppRoute.SelectOrganization()
			: AppRoute.ChatIndex({ orgSlug: session.orgSlug }),
	)

/** The phone is signed in before it draws a route: the sign-in pages send it home. */
const home = (inputs: Base) => pageCall("Redirect", "home", { href: homeOf(inputs.session) })

const signInRoute = AppRoute.SignIn({ redirectUrl: Option.none(), error: Option.none() })

const inbox =
	<Tag extends RouteTag>(tab: "mentions" | "unreads" | "all") =>
	({ route, session, nowMs, isMobile }: PageInputs<Tag>) =>
		pageCall("Inbox", "orgSlug" in route ? String(route.orgSlug) : route._tag, {
			session,
			tab,
			nowMs,
			isMobile,
		})

type ChannelTag = "ChatChannel" | "ChatFiles" | "ChatFilesMedia"

/** The web's channel page, one instance per channel; its tabs keep the instance. */
const channelPage = (
	inputs: Base & { readonly route: RouteOf<ChannelTag> },
	tab: "messages" | "files" | "media",
) => {
	const { route, session, install } = inputs
	const { organization, user } = session
	if (organization === null || user === null) return null
	return pageCall("ChannelPage", route.channelId, {
		orgSlug: route.orgSlug,
		channelId: route.channelId,
		tab,
		organizationId: organization.id,
		userId: user.id,
		cdnUrl: install.cdnUrl,
		linkPreviewUrl: install.linkPreviewUrl,
		nowMs: inputs.nowMs,
		isMobile: inputs.isMobile,
		ready: session.auth === "SignedIn",
	})
}

/** A page another platform has (the desktop app's), where a link to it lands on the phone. */
const desktopOnly = (title: string, description: string) =>
	pageCall("Unavailable", title, { title, description })

export const screens: Registry = {
	Root: {
		page: (inputs) =>
			inputs.shell === "stack"
				? home(inputs)
				: pageCall("Root", "root", { session: inputs.session, isMobile: inputs.isMobile }),
	},
	SignIn: {
		page: (inputs) => {
			if (inputs.shell === "stack") return home(inputs)
			const redirectUrl = safeReturnTo(Option.getOrNull(inputs.route.redirectUrl))
			return pageCall("SignIn", "SignIn", {
				mode: "SignIn",
				redirectUrl,
				initialError: Option.getOrNull(inputs.route.error),
				switchHref: hrefOf(AppRoute.SignUp({ redirectUrl: Option.fromNullishOr(redirectUrl) })),
			})
		},
	},
	SignUp: {
		page: (inputs) => {
			if (inputs.shell === "stack") return home(inputs)
			const redirectUrl = safeReturnTo(Option.getOrNull(inputs.route.redirectUrl))
			return pageCall("SignIn", "SignUp", {
				mode: "SignUp",
				redirectUrl,
				initialError: null,
				switchHref: hrefOf(
					AppRoute.SignIn({ redirectUrl: Option.fromNullishOr(redirectUrl), error: Option.none() }),
				),
			})
		},
	},
	AuthRegister: {
		page: (inputs) =>
			inputs.shell === "stack"
				? home(inputs)
				: pageCall("Register", hrefOf(inputs.route), {
						flowId: Option.getOrNull(inputs.route.flowId),
						reference: Option.getOrNull(inputs.route.reference),
						signInHref: hrefOf(signInRoute),
					}),
	},
	AuthContinue: {
		page: (inputs) =>
			inputs.shell === "stack"
				? home(inputs)
				: pageCall("Continue", hrefOf(inputs.route), {
						provider: Option.getOrNull(inputs.route.provider),
						signInHref: hrefOf(signInRoute),
					}),
	},
	AuthDesktop: {
		title: "Desktop sign-in",
		page: (inputs) =>
			inputs.shell === "stack"
				? desktopOnly(
						"Desktop sign-in",
						"Open this link on the computer where the Hazel desktop app is signing in.",
					)
				: pageCall("AuthDesktop", hrefOf(inputs.route), {
						attempt: Option.getOrNull(inputs.route.attempt),
						session: inputs.session,
						signInHref: signInOf(inputs, inputs.route),
					}),
	},
	// An invitation email's link and a workspace's public invite link (`hazelchat:///invite/<token>`).
	Invite: {
		title: "Invitation",
		page: (inputs) =>
			pageCall("Invite", inputs.route.token, {
				token: inputs.route.token,
				session: inputs.session,
				signInHref: signInOf(inputs, inputs.route),
			}),
	},
	Join: {
		title: "Join",
		page: (inputs) =>
			pageCall("Join", inputs.route.slug, {
				slug: inputs.route.slug,
				session: inputs.session,
				signInHref: signInOf(inputs, inputs.route),
			}),
	},
	BotInstall: {
		title: "Install bot",
		page: (inputs) =>
			pageCall("BotInstall", hrefOf(inputs.route), {
				request: installRequestOf(inputs.route),
				session: inputs.session,
				signInHref: signInOf(inputs, inputs.route),
			}),
	},
	OAuthAuthorize: {
		title: "Authorize",
		page: (inputs) =>
			pageCall("OAuthAuthorize", hrefOf(inputs.route), {
				request: agentRequestOf(inputs.route),
				session: inputs.session,
				signInHref: signInOf(inputs, inputs.route),
			}),
	},
	// One instance per visit; `?step=` changes reach it as props.
	Onboarding: {
		page: ({ route, session, theme, nowMs }) =>
			pageCall("Onboarding", route._tag, {
				session,
				urlStep: Option.getOrNull(route.step),
				orgId: Option.getOrNull(route.orgId),
				theme,
				nowMs,
			}),
	},
	OnboardingSetupOrganization: {
		page: ({ install }) =>
			pageCall("SetupOrganization", "setup-organization", {
				shareHost: shareHostOf(install.appOrigin),
			}),
	},
	// More's "Switch workspace": the user's workspaces, listed even when there is one on the phone
	// (from inside a workspace, the pick is the user's). Picking one moves the session.
	SelectOrganization: {
		title: "Workspaces",
		page: ({ session, isMobile, shell, install }) =>
			pageCall("SelectOrganization", "select-organization", {
				session,
				isMobile,
				createHref: hrefOf(AppRoute.OnboardingSetupOrganization({ orgId: Option.none() })),
				shareHost: shareHostOf(install.appOrigin),
				openSingle: shell === "frame",
			}),
	},
	// Members: pushed under Home on the phone, as the web keeps it under Home.
	OrgHome: {
		title: "Members",
		framed: true,
		page: ({ route, session, isMobile }) => pageCall("Home", route.orgSlug, { session, isMobile }),
	},
	// The channel list: the phone's Home tab, and the web's phone layout (its shell draws the list).
	ChatIndex: {
		tab: "home",
		page: ({ route, session, isMobile }) => {
			if (!isMobile) return pageCall("ChatIndex", route.orgSlug, { session })
			const { organization, user } = session
			if (organization === null || user === null) return null
			return pageCall("ChannelList", route.orgSlug, {
				organizationId: organization.id,
				userId: user.id,
				orgSlug: route.orgSlug,
				activeChannelId: null,
				membersActive: false,
				hintDismissed: true,
				paletteKey: null,
				chrome: true,
			})
		},
	},
	// A phone's DMs list; a wide screen's cards page.
	ChatDms: {
		tab: "dms",
		title: "DMs",
		page: ({ route, session, isMobile, nowMs }) => {
			if (!isMobile) return pageCall("DmsCards", route.orgSlug, { session })
			const { organization, user } = session
			if (organization === null || user === null) return null
			return pageCall("DmsList", `${organization.id}:${user.id}`, {
				organizationId: organization.id,
				userId: user.id,
				orgSlug: route.orgSlug,
				nowMs,
			})
		},
	},
	OrgMore: {
		tab: "more",
		title: "More",
		page: ({ route, session }) =>
			pageCall("More", route.orgSlug, { session, hrefs: moreHrefsOf(route.orgSlug) }),
	},
	// The phone's channel screen, and its Files and All media as their own screens.
	ChatChannel: {
		page: (inputs) => {
			if (inputs.shell === "frame") return channelPage(inputs, "messages")
			const { route, session, install, nowMs } = inputs
			const { organization, user } = session
			if (organization === null || user === null) return null
			return pageCall("ChannelScreen", route.channelId, {
				orgSlug: route.orgSlug,
				channelId: route.channelId,
				organizationId: organization.id,
				userId: user.id,
				cdnUrl: install.cdnUrl,
				linkPreviewUrl: install.linkPreviewUrl,
				nowMs,
			})
		},
	},
	ChatFiles: {
		title: "Files",
		framed: true,
		page: (inputs) =>
			inputs.shell === "frame"
				? channelPage(inputs, "files")
				: pageCall("Files", inputs.route.channelId, {
						channelId: inputs.route.channelId,
						orgSlug: inputs.route.orgSlug,
						cdnUrl: inputs.install.cdnUrl,
					}),
	},
	ChatFilesMedia: {
		title: "Media",
		page: (inputs) =>
			inputs.shell === "frame"
				? channelPage(inputs, "media")
				: pageCall("Media", inputs.route.channelId, {
						channelId: inputs.route.channelId,
						orgSlug: inputs.route.orgSlug,
						cdnUrl: inputs.install.cdnUrl,
					}),
	},
	// The inbox's tabs share one instance per org.
	NotificationsMentions: { tab: "activity", title: "Mentions", framed: true, page: inbox("mentions") },
	NotificationsUnreads: { title: "Unreads", framed: true, page: inbox("unreads") },
	NotificationsAll: { title: "All activity", framed: true, page: inbox("all") },
	// The inbox's former per-source tabs: their rows are all under All now.
	NotificationsGeneral: { title: "All activity", framed: true, page: inbox("all") },
	NotificationsThreads: { title: "All activity", framed: true, page: inbox("all") },
	NotificationsDms: { title: "All activity", framed: true, page: inbox("all") },
	Profile: {
		title: "Profile",
		framed: true,
		page: ({ route, session }) =>
			pageCall("Profile", route.userId, {
				userId: route.userId,
				session,
				editHref: hrefOf(AppRoute.MySettingsProfile({ orgSlug: route.orgSlug })),
			}),
	},
	// Channel settings: the phone's details list, each page pushed; the web's tabs open on Overview.
	ChannelSettings: {
		title: "Details",
		framed: true,
		page: ({ route, shell }) =>
			shell === "stack"
				? pageCall("ChannelDetails", route.channelId, {
						orgSlug: route.orgSlug,
						channelId: route.channelId,
					})
				: pageCall("Redirect", route.channelId, {
						href: hrefOf(
							AppRoute.ChannelSettingsOverview({
								orgSlug: route.orgSlug,
								channelId: route.channelId,
							}),
						),
					}),
	},
	ChannelSettingsOverview: {
		title: "Overview",
		framed: true,
		page: ({ route, session }) =>
			pageCall("ChannelOverview", route.channelId, {
				channelId: route.channelId,
				session,
				// The customer's page is this prefix and its account id (`CustomerDetail`).
				customerHrefPrefix: `${hrefOf(AppRoute.CustomersOverview({ orgSlug: route.orgSlug }))}/`,
			}),
	},
	ChannelSettingsIntegrations: {
		title: "Integrations",
		framed: true,
		page: ({ route, session, nowMs }) =>
			pageCall("ChannelIntegrations", route.channelId, { channelId: route.channelId, session, nowMs }),
	},
	ChannelSettingsConnect: {
		title: "Connect",
		framed: true,
		page: ({ route, session }) =>
			pageCall("ChannelConnect", route.channelId, { channelId: route.channelId, session }),
	},
	// Workspace settings.
	SettingsGeneral: {
		title: "Workspace",
		framed: true,
		page: ({ route, session, install, nowMs }) =>
			pageCall("SettingsGeneral", route.orgSlug, {
				session,
				orgSlug: route.orgSlug,
				origin: install.appOrigin,
				nowMs,
			}),
	},
	TeamSettings: {
		title: "Team",
		framed: true,
		page: ({ route, session }) => pageCall("Team", route.orgSlug, { session }),
	},
	SettingsInvitations: {
		title: "Invitations",
		framed: true,
		page: ({ route, session }) => pageCall("Invitations", route.orgSlug, { session }),
	},
	SettingsGroups: {
		title: "Groups",
		framed: true,
		page: ({ route, session }) => pageCall("Groups", route.orgSlug, { session }),
	},
	SettingsCustomEmojis: {
		title: "Custom emojis",
		framed: true,
		page: ({ route, session, nowMs }) => pageCall("CustomEmojis", route.orgSlug, { session, nowMs }),
	},
	SettingsDebug: {
		title: "Debug",
		framed: true,
		page: ({ route, install }) =>
			pageCall("Debug", route.orgSlug, {
				production: install.production,
				generalHref: hrefOf(AppRoute.SettingsGeneral({ orgSlug: route.orgSlug })),
			}),
	},
	SettingsConnectInvites: {
		title: "Connect invites",
		framed: true,
		page: ({ route, session }) => pageCall("ConnectInvites", route.orgSlug, { session }),
	},
	// Keyed by organization: another workspace mounts a fresh page.
	SettingsChatSync: {
		title: "Chat sync",
		framed: true,
		page: ({ route, session }) =>
			session.organization === null
				? null
				: pageCall("ChatSync", session.organization.id, {
						organizationId: session.organization.id,
						orgSlug: route.orgSlug,
					}),
	},
	// One instance per connection; another workspace mounts a fresh page.
	SettingsChatSyncConnection: {
		title: "Connection",
		framed: true,
		page: ({ route, session }) =>
			pageCall(
				"ChatSyncConnection",
				`${session.organization?.id ?? route.orgSlug}:${route.connectionId}`,
				{
					connectionId: route.connectionId,
					session,
				},
			),
	},
	SettingsIntegrations: {
		title: "Integrations",
		framed: true,
		page: ({ route, session }) =>
			pageCall("Integrations", route.orgSlug, { orgSlug: route.orgSlug, session }),
	},
	SettingsIntegrationsInstalled: {
		title: "Installed apps",
		framed: true,
		page: ({ route, session }) =>
			pageCall("InstalledApps", route.orgSlug, { orgSlug: route.orgSlug, session }),
	},
	SettingsIntegrationsMarketplace: {
		title: "Marketplace",
		framed: true,
		page: ({ route, session }) => pageCall("Marketplace", route.orgSlug, { session }),
	},
	SettingsIntegrationsYourApps: {
		title: "Your apps",
		framed: true,
		page: ({ route, session }) => pageCall("YourApps", route.orgSlug, { session }),
	},
	// Keyed by integration: the OAuth callback's search is read when it mounts.
	SettingsIntegration: {
		title: "Integration",
		framed: true,
		page: ({ route, session, nowMs }) =>
			pageCall("Integration", `${route.orgSlug}/${route.integrationId}`, {
				integrationId: route.integrationId,
				connectionStatus: Option.getOrNull(route.connectionStatus),
				errorCode: Option.getOrNull(route.errorCode),
				session,
				nowMs,
			}),
	},
	// My settings.
	MySettingsAppearance: {
		title: "Appearance",
		framed: true,
		page: ({ route, theme }) => pageCall("Appearance", route.orgSlug, { theme }),
	},
	MySettingsNotifications: {
		title: "Notifications",
		framed: true,
		page: ({ route, session, soundSettings, nowMs }) =>
			pageCall("NotificationSettings", route.orgSlug, { session, soundSettings, nowMs }),
	},
	MySettingsDesktop: {
		title: "Desktop",
		page: ({ route, shell }) =>
			shell === "stack"
				? desktopOnly(
						"Desktop app",
						"Launch at login and updates are settings of the Hazel desktop app.",
					)
				: pageCall("DesktopSettings", route.orgSlug, {}),
	},
	MySettingsKeybinds: {
		title: "Keyboard shortcuts",
		page: ({ route, shell }) =>
			shell === "stack"
				? desktopOnly(
						"Keyboard shortcuts",
						"Shortcuts are set in Hazel on the web and the desktop app.",
					)
				: pageCall("Keybinds", route.orgSlug, {}),
	},
	// Keyed by user too: another user starts a fresh form.
	MySettingsProfile: {
		title: "Profile",
		framed: true,
		page: ({ route, session }) =>
			pageCall("MyProfile", `${route.orgSlug}:${session.user?.id ?? ""}`, { session }),
	},
	MySettingsAgents: {
		title: "Agents",
		framed: true,
		page: ({ route, nowMs }) => pageCall("Agents", route.orgSlug, { nowMs }),
	},
	// The OAuth callback's query is read once, when the page opens.
	MySettingsLinkedAccounts: {
		title: "Linked accounts",
		framed: true,
		page: ({ route, session }) =>
			pageCall("LinkedAccounts", route.orgSlug, {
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
			}),
	},
	// Customers, one instance per org.
	CustomersOverview: {
		title: "Overview",
		framed: true,
		page: ({ route, session, isMobile, nowMs }) =>
			pageCall("CustomersOverview", route.orgSlug, { session, isMobile, nowMs }),
	},
	CustomersAttention: {
		title: "Needs attention",
		page: ({ route, session, nowMs }) => pageCall("Attention", route.orgSlug, { session, nowMs }),
	},
	CustomersInbox: {
		title: "Support inbox",
		page: ({ route, session, nowMs }) => pageCall("CustomersInbox", route.orgSlug, { session, nowMs }),
	},
	CustomersSupportReport: {
		title: "Support",
		framed: true,
		page: ({ route, session, isMobile }) =>
			pageCall("SupportReport", route.orgSlug, { session, isMobile }),
	},
	// `?view=` changes reach the page as a prop.
	CustomersList: {
		title: "Customers",
		framed: true,
		page: ({ route, session, nowMs, isMobile }) =>
			pageCall("CustomersList", route.orgSlug, {
				session,
				view: Option.getOrNull(route.view),
				nowMs,
				isMobile,
			}),
	},
	// One instance per account: a tab change keeps it.
	CustomerDetail: {
		title: "Customer",
		page: ({ route, session, isMobile, nowMs }) =>
			pageCall("CustomerDetail", `${route.orgSlug}:${route.accountId}`, {
				accountId: route.accountId,
				tab: Option.getOrElse(route.tab, () => "overview" as const),
				session,
				isMobile,
				nowMs,
			}),
	},
	// The rule list, and `/new` with the picker open (its own instance, so the picker opens with it).
	CustomersSettingsSignals: {
		title: "Signals",
		page: ({ route, session, nowMs }) =>
			pageCall("Signals", route.orgSlug, { session, pickerOpen: false, nowMs }),
	},
	CustomersSettingsSignalNew: {
		title: "New signal",
		page: ({ route, session, nowMs }) =>
			Option.match(route.template, {
				onNone: () =>
					pageCall("Signals", `${route.orgSlug}:new`, { session, pickerOpen: true, nowMs }),
				onSome: (template) =>
					pageCall("SignalRule", route.orgSlug, { session, ruleId: null, template, nowMs }),
			}),
	},
	CustomersSettingsSignalRule: {
		title: "Signal",
		page: ({ route, session, nowMs }) =>
			pageCall("SignalRule", route.orgSlug, { session, ruleId: route.ruleId, template: null, nowMs }),
	},
	CustomersSettingsPlans: {
		title: "Plans",
		framed: true,
		page: ({ route, session }) => pageCall("Plans", route.orgSlug, { session }),
	},
	CustomersSettingsSla: {
		title: "SLA",
		framed: true,
		page: ({ route, session }) => pageCall("Sla", route.orgSlug, { session }),
	},
	CustomersSettingsFeatureFlags: {
		title: "Feature flags",
		framed: true,
		page: ({ route, session }) => pageCall("FeatureFlags", route.orgSlug, { session }),
	},
	CustomersSettingsSources: {
		title: "Sources",
		framed: true,
		page: ({ route, session, nowMs, install }) =>
			pageCall("Sources", route.orgSlug, { session, nowMs, canSeedDemo: install.canSeedDemo }),
	},
	CustomersSourceDetail: {
		title: "Source",
		framed: true,
		page: ({ route, session, nowMs, install }) =>
			pageCall("SourceDetail", `${route.orgSlug}:${route.provider}`, {
				session,
				provider: route.provider,
				nowMs,
				backendUrl: install.apiUrl,
			}),
	},
	CustomersUnmatched: {
		title: "Unmatched",
		framed: true,
		page: ({ route, session }) => pageCall("Unmatched", route.orgSlug, { session }),
	},
	NotFound: {
		title: "Not found",
		page: ({ route, session }) =>
			pageCall("NotFound", route.path, { path: route.path, homeHref: homeOf(session) }),
	},
}

/** A route's entry. */
const entryOf = <Tag extends RouteTag>(route: RouteOf<Tag>): Entry<Tag> =>
	// SAFETY: `Registry` maps each tag to its own `Entry`, and `route._tag` is `Tag`.
	screens[route._tag as Tag] as Entry<Tag>

export const tabOf = (route: AppRoute): AppTab | null => entryOf(route).tab ?? null
export const titleOf = (route: AppRoute): string => entryOf(route).title ?? ""

/** The page `inputs.route` draws, or `null` while what it needs is not known yet. */
export const pageOf = (inputs: PageInputs): PageCall | null =>
	// SAFETY: `inputs.route` is the route of its own tag, the entry `entryOf` looks up takes it.
	(entryOf(inputs.route).page as (inputs: PageInputs) => PageCall | null)(inputs)

/** The title of the screen a stack puts a framed page in (`Entry.framed`), or `null` for none. */
export const frameOf = (route: AppRoute): string | null => {
	const entry = entryOf(route)
	return entry.framed === true ? (entry.title ?? "") : null
}
