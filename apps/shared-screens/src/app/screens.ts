/**
 * The app's routes, one table for every host: each route's page (`./pages`), its instance key and
 * props, and on the phone its tab and the bar of a page with no screen of its own. The web's frame
 * and the phone's stacks both draw from here; a host only says how it loads each page
 * (`PageTable`). Every route has an entry, so a new route fails to compile until it says what it
 * draws everywhere.
 */
import type { IconName } from "@hazel/ui/vocabulary/options"
import type { OrganizationId } from "@hazel/schema"
import { Match, Option, Schema } from "effect"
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

/**
 * How many screens the host shows at once: `stacked` is one at a time with push navigation (the
 * phone app, and the web's narrow layout); `split` sets lists and pages side by side (a wide window).
 * Only this registry reads it, to pick a stacked layout's own page for a route; no page takes it.
 */
export type Layout = "stacked" | "split"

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
	/**
	 * The install the app signs in to, as the sign-in page names it, where the visitor can change it
	 * (the native and desktop apps); `null` where it is the page's own origin (the web).
	 */
	server: Schema.NullOr(Schema.Struct({ label: Schema.String, isDefault: Schema.Boolean })),
})
export type Install = typeof Install.Type

/** What a route's page is drawn from: its route, the session, the host, and the app's own state. */
export interface PageInputs<Tag extends RouteTag = RouteTag> {
	readonly route: RouteOf<Tag>
	readonly session: Session
	readonly shell: Shell
	readonly layout: Layout
	readonly nowMs: number
	readonly install: Install
	/** The app's theme and notification sounds, which my settings change through the app. */
	readonly theme: ThemePreference
	readonly soundSettings: SoundSettings
}

interface Entry<Tag extends RouteTag> {
	/** The tab whose root this route is (it selects that tab instead of pushing). */
	readonly tab?: AppTab
	/**
	 * The bar title of a page with no screen of its own (the web frames it in its shell): the phone
	 * puts it in a screen with this title. A page that draws its own screen titles it itself.
	 */
	readonly frame?: string
	/** The page, or `null` while what it needs is not known yet (the session's organization). */
	readonly page: (inputs: PageInputs<Tag>) => PageCall | null
}

type Registry = { readonly [Tag in RouteTag]: Entry<Tag> }

/** A page's inputs without its route (`RouteOf` makes `PageInputs` invariant in its tag). */
type Base = Omit<PageInputs, "route">

/**
 * The host the create-workspace form shows a workspace's URL under: the web app's as it is
 * (`app.hazel.sh`), since a workspace lives at `<appOrigin>/<slug>` from every platform.
 */
export const shareHostOf = (appOrigin: string) => {
	try {
		return new URL(appOrigin).host
	} catch {
		return appOrigin
	}
}

/** Sign in, then back to `route`, within the app on every platform (an invitation, a join link). */
const signInHereOf = (route: AppRoute) =>
	hrefOf(AppRoute.SignIn({ redirectUrl: Option.some(hrefOf(route)), error: Option.none() }))

/**
 * Sign in for a web-only flow (OAuth consent, a bot's install, the desktop handoff), then back to
 * `route`: in the app on the web, on the install's web app from the phone.
 */
const signInOf = ({ shell, install }: Base, route: AppRoute) => {
	const href = signInHereOf(route)
	return shell === "stack" ? `${install.appOrigin}${href}` : href
}

/** Where a signed-in visitor starts: the workspace's chat list, or their workspaces while it has no slug. */
const homeOf = (session: Session) =>
	hrefOf(
		session.orgSlug === null
			? AppRoute.SelectOrganization()
			: AppRoute.ChatIndex({ orgSlug: session.orgSlug }),
	)

/**
 * Where entering an organization lands, or its slug setup step while it has no slug yet: the
 * channel list where screens stack (its tab bar has no Home), the organization's home beside it.
 */
export const organizationEntryOf = (
	organization: { readonly id: OrganizationId; readonly slug: string | null },
	layout: Layout,
): AppRoute => {
	const { slug } = organization
	if (slug === null || slug === "")
		return AppRoute.OnboardingSetupOrganization({ orgId: Option.some(organization.id) })
	return Match.value(layout).pipe(
		Match.when("stacked", () => AppRoute.ChatIndex({ orgSlug: slug })),
		Match.when("split", () => AppRoute.OrgHome({ orgSlug: slug })),
		Match.exhaustive,
	)
}

/** Where a signed-in visitor is sent from the sign-in pages: home. */
const home = (inputs: Base) => pageCall("Redirect", "home", { href: homeOf(inputs.session) })

/**
 * The phone is signed in before it leaves the sign-in pages (`app/gate`): signed in, they send it
 * home. The web draws them whatever the session (a fresh sign-in replaces it).
 */
const isSignedInStack = ({ shell, session }: Base) => shell === "stack" && session.auth === "SignedIn"

/** The sign-in page's install, which the native and desktop apps let the visitor change. */
const initialServerOf = ({ install }: Base) =>
	install.server === null ? null : { ...install.server, form: null }

const signInRoute = AppRoute.SignIn({ redirectUrl: Option.none(), error: Option.none() })

type InboxTag =
	| "NotificationsMentions"
	| "NotificationsUnreads"
	| "NotificationsAll"
	| "NotificationsGeneral"
	| "NotificationsThreads"
	| "NotificationsDms"

/** The inbox's tabs share one instance per org. */
const inbox =
	<Tag extends InboxTag>(tab: "mentions" | "unreads" | "all") =>
	({ route, session, nowMs }: PageInputs<Tag>) => {
		const inboxRoute: RouteOf<InboxTag> = route
		return pageCall("Inbox", inboxRoute.orgSlug, { session, tab, nowMs })
	}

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
		ready: session.auth === "SignedIn",
	})
}

/** A page another platform has (the desktop app's), where a link to it lands on the phone. */
const desktopOnly = (title: string, description: string) =>
	pageCall("Unavailable", title, { title, description })

export const screens: Registry = {
	Root: {
		page: (inputs) =>
			inputs.shell === "stack" ? home(inputs) : pageCall("Root", "root", { session: inputs.session }),
	},
	SignIn: {
		page: (inputs) => {
			if (isSignedInStack(inputs)) return home(inputs)
			const redirectUrl = safeReturnTo(Option.getOrNull(inputs.route.redirectUrl))
			return pageCall("SignIn", "SignIn", {
				mode: "SignIn",
				redirectUrl,
				initialError: Option.getOrNull(inputs.route.error),
				switchHref: hrefOf(AppRoute.SignUp({ redirectUrl: Option.fromNullishOr(redirectUrl) })),
				initialServer: initialServerOf(inputs),
			})
		},
	},
	SignUp: {
		page: (inputs) => {
			if (isSignedInStack(inputs)) return home(inputs)
			const redirectUrl = safeReturnTo(Option.getOrNull(inputs.route.redirectUrl))
			return pageCall("SignIn", "SignUp", {
				mode: "SignUp",
				redirectUrl,
				initialError: null,
				switchHref: hrefOf(
					AppRoute.SignIn({ redirectUrl: Option.fromNullishOr(redirectUrl), error: Option.none() }),
				),
				initialServer: initialServerOf(inputs),
			})
		},
	},
	AuthRegister: {
		page: (inputs) =>
			isSignedInStack(inputs)
				? home(inputs)
				: pageCall("Register", hrefOf(inputs.route), {
						flowId: Option.getOrNull(inputs.route.flowId),
						reference: Option.getOrNull(inputs.route.reference),
						signInHref: hrefOf(signInRoute),
					}),
	},
	AuthContinue: {
		page: (inputs) =>
			isSignedInStack(inputs)
				? home(inputs)
				: pageCall("Continue", hrefOf(inputs.route), {
						provider: Option.getOrNull(inputs.route.provider),
						signInHref: hrefOf(signInRoute),
					}),
	},
	AuthDesktop: {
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
		page: (inputs) =>
			pageCall("Invite", inputs.route.token, {
				token: inputs.route.token,
				session: inputs.session,
				signInHref: signInHereOf(inputs.route),
			}),
	},
	Join: {
		page: (inputs) =>
			pageCall("Join", inputs.route.slug, {
				slug: inputs.route.slug,
				session: inputs.session,
				signInHref: signInHereOf(inputs.route),
			}),
	},
	BotInstall: {
		page: (inputs) =>
			pageCall("BotInstall", hrefOf(inputs.route), {
				request: installRequestOf(inputs.route),
				session: inputs.session,
				signInHref: signInOf(inputs, inputs.route),
			}),
	},
	OAuthAuthorize: {
		page: (inputs) =>
			pageCall("OAuthAuthorize", hrefOf(inputs.route), {
				request: agentRequestOf(inputs.route),
				session: inputs.session,
				signInHref: signInOf(inputs, inputs.route),
			}),
	},
	// One instance per visit; `?step=` changes reach it as props.
	Onboarding: {
		page: ({ route, session, theme, nowMs, install }) =>
			pageCall("Onboarding", route._tag, {
				session,
				urlStep: Option.getOrNull(route.step),
				orgId: Option.getOrNull(route.orgId),
				theme,
				nowMs,
				shareHost: shareHostOf(install.appOrigin),
			}),
	},
	OnboardingSetupOrganization: {
		page: ({ install }) =>
			pageCall("SetupOrganization", "setup-organization", {
				shareHost: shareHostOf(install.appOrigin),
			}),
	},
	// The user's workspaces; a single one opens at once, except from inside a workspace on the phone
	// (More's "Switch workspace"), where the pick is the user's. Picking one moves the session.
	SelectOrganization: {
		page: ({ session, shell, install }) =>
			pageCall("SelectOrganization", "select-organization", {
				session,
				createHref: hrefOf(AppRoute.OnboardingSetupOrganization({ orgId: Option.none() })),
				shareHost: shareHostOf(install.appOrigin),
				openSingle: shell === "frame" || session.organization === null || session.orgSlug === null,
			}),
	},
	// Members: pushed under Home on the phone, as the web keeps it under Home.
	OrgHome: {
		frame: "Members",
		page: ({ route, session }) => pageCall("Home", route.orgSlug, { session }),
	},
	// The channel list: the phone's Home tab, and the web's stacked layout (its shell draws the list).
	ChatIndex: {
		tab: "home",
		page: ({ route, session, layout }) => {
			if (layout === "split") return pageCall("ChatIndex", route.orgSlug, { session })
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
	// A stacked layout's DMs list; a split one's cards page.
	ChatDms: {
		tab: "dms",
		page: ({ route, session, layout, nowMs }) => {
			if (layout === "split") return pageCall("DmsCards", route.orgSlug, { session })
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
		frame: "Files",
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
		page: (inputs) =>
			inputs.shell === "frame"
				? channelPage(inputs, "media")
				: pageCall("Media", inputs.route.channelId, {
						channelId: inputs.route.channelId,
						orgSlug: inputs.route.orgSlug,
						cdnUrl: inputs.install.cdnUrl,
					}),
	},
	NotificationsMentions: { tab: "activity", frame: "Mentions", page: inbox("mentions") },
	NotificationsUnreads: { frame: "Unreads", page: inbox("unreads") },
	NotificationsAll: { frame: "All activity", page: inbox("all") },
	// The inbox's former per-source tabs: their rows are all under All now.
	NotificationsGeneral: { frame: "All activity", page: inbox("all") },
	NotificationsThreads: { frame: "All activity", page: inbox("all") },
	NotificationsDms: { frame: "All activity", page: inbox("all") },
	Profile: {
		frame: "Profile",
		page: ({ route, session }) =>
			pageCall("Profile", route.userId, {
				userId: route.userId,
				session,
				editHref: hrefOf(AppRoute.MySettingsProfile({ orgSlug: route.orgSlug })),
			}),
	},
	// Channel settings: the phone's details list, each page pushed; the web's tabs open on Overview.
	ChannelSettings: {
		frame: "Details",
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
		frame: "Overview",
		page: ({ route, session }) =>
			pageCall("ChannelOverview", route.channelId, {
				channelId: route.channelId,
				session,
				// The customer's page is this prefix and its account id (`CustomerDetail`).
				customerHrefPrefix: `${hrefOf(AppRoute.CustomersOverview({ orgSlug: route.orgSlug }))}/`,
			}),
	},
	ChannelSettingsIntegrations: {
		frame: "Integrations",
		page: ({ route, session, nowMs }) =>
			pageCall("ChannelIntegrations", route.channelId, { channelId: route.channelId, session, nowMs }),
	},
	ChannelSettingsConnect: {
		frame: "Connect",
		page: ({ route, session, nowMs }) =>
			pageCall("ChannelConnect", route.channelId, { channelId: route.channelId, session, nowMs }),
	},
	// Workspace settings.
	SettingsGeneral: {
		frame: "Workspace",
		page: ({ route, session, install, nowMs }) =>
			pageCall("SettingsGeneral", route.orgSlug, {
				session,
				orgSlug: route.orgSlug,
				origin: install.appOrigin,
				nowMs,
			}),
	},
	TeamSettings: {
		frame: "Team",
		page: ({ route, session }) => pageCall("Team", route.orgSlug, { session }),
	},
	SettingsInvitations: {
		frame: "Invitations",
		page: ({ route, session, nowMs }) => pageCall("Invitations", route.orgSlug, { session, nowMs }),
	},
	SettingsGroups: {
		frame: "Groups",
		page: ({ route, session }) => pageCall("Groups", route.orgSlug, { session }),
	},
	SettingsCustomEmojis: {
		frame: "Custom emojis",
		page: ({ route, session, nowMs }) => pageCall("CustomEmojis", route.orgSlug, { session, nowMs }),
	},
	SettingsDebug: {
		frame: "Debug",
		page: ({ route, install }) =>
			pageCall("Debug", route.orgSlug, {
				production: install.production,
				generalHref: hrefOf(AppRoute.SettingsGeneral({ orgSlug: route.orgSlug })),
			}),
	},
	SettingsConnectInvites: {
		frame: "Connect invites",
		page: ({ route, session, nowMs }) => pageCall("ConnectInvites", route.orgSlug, { session, nowMs }),
	},
	// Keyed by organization: another workspace mounts a fresh page.
	SettingsChatSync: {
		frame: "Chat sync",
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
		frame: "Connection",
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
		frame: "Integrations",
		page: ({ route, session }) =>
			pageCall("Integrations", route.orgSlug, { orgSlug: route.orgSlug, session }),
	},
	SettingsIntegrationsInstalled: {
		frame: "Installed apps",
		page: ({ route, session }) =>
			pageCall("InstalledApps", route.orgSlug, { orgSlug: route.orgSlug, session }),
	},
	SettingsIntegrationsMarketplace: {
		frame: "Marketplace",
		page: ({ route, session }) => pageCall("Marketplace", route.orgSlug, { session }),
	},
	SettingsIntegrationsYourApps: {
		frame: "Your apps",
		page: ({ route, session }) => pageCall("YourApps", route.orgSlug, { session }),
	},
	// Keyed by integration: the OAuth callback's search is read when it mounts.
	SettingsIntegration: {
		frame: "Integration",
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
		frame: "Appearance",
		page: ({ route, theme }) => pageCall("Appearance", route.orgSlug, { theme }),
	},
	MySettingsNotifications: {
		frame: "Notifications",
		page: ({ route, session, soundSettings, nowMs }) =>
			pageCall("NotificationSettings", route.orgSlug, { session, soundSettings, nowMs }),
	},
	MySettingsDesktop: {
		page: ({ route, shell }) =>
			shell === "stack"
				? desktopOnly(
						"Desktop app",
						"Launch at login and updates are settings of the Hazel desktop app.",
					)
				: pageCall("DesktopSettings", route.orgSlug, {}),
	},
	MySettingsKeybinds: {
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
		frame: "Profile",
		page: ({ route, session }) =>
			pageCall("MyProfile", `${route.orgSlug}:${session.user?.id ?? ""}`, { session }),
	},
	MySettingsAgents: {
		frame: "Agents",
		page: ({ route, nowMs }) => pageCall("Agents", route.orgSlug, { nowMs }),
	},
	// The OAuth callback's query is read once, when the page opens.
	MySettingsLinkedAccounts: {
		frame: "Linked accounts",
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
		frame: "Overview",
		page: ({ route, session, nowMs }) => pageCall("CustomersOverview", route.orgSlug, { session, nowMs }),
	},
	CustomersAttention: {
		page: ({ route, session, nowMs }) => pageCall("Attention", route.orgSlug, { session, nowMs }),
	},
	CustomersInbox: {
		page: ({ route, session, nowMs }) => pageCall("CustomersInbox", route.orgSlug, { session, nowMs }),
	},
	CustomersSupportReport: {
		frame: "Support",
		page: ({ route, session }) => pageCall("SupportReport", route.orgSlug, { session }),
	},
	// `?view=` changes reach the page as a prop.
	CustomersList: {
		frame: "Customers",
		page: ({ route, session, nowMs }) =>
			pageCall("CustomersList", route.orgSlug, { session, view: Option.getOrNull(route.view), nowMs }),
	},
	// One instance per account: a tab change keeps it.
	CustomerDetail: {
		page: ({ route, session, nowMs }) =>
			pageCall("CustomerDetail", `${route.orgSlug}:${route.accountId}`, {
				accountId: route.accountId,
				tab: Option.getOrElse(route.tab, () => "overview" as const),
				session,
				nowMs,
			}),
	},
	// The rule list, and `/new` with the picker open (its own instance, so the picker opens with it).
	CustomersSettingsSignals: {
		page: ({ route, session, nowMs }) =>
			pageCall("Signals", route.orgSlug, { session, pickerOpen: false, nowMs }),
	},
	CustomersSettingsSignalNew: {
		page: ({ route, session, nowMs }) =>
			Option.match(route.template, {
				onNone: () =>
					pageCall("Signals", `${route.orgSlug}:new`, { session, pickerOpen: true, nowMs }),
				onSome: (template) =>
					pageCall("SignalRule", route.orgSlug, { session, ruleId: null, template, nowMs }),
			}),
	},
	CustomersSettingsSignalRule: {
		page: ({ route, session, nowMs }) =>
			pageCall("SignalRule", route.orgSlug, { session, ruleId: route.ruleId, template: null, nowMs }),
	},
	CustomersSettingsPlans: {
		frame: "Plans",
		page: ({ route, session }) => pageCall("Plans", route.orgSlug, { session }),
	},
	CustomersSettingsSla: {
		frame: "SLA",
		page: ({ route, session }) => pageCall("Sla", route.orgSlug, { session }),
	},
	CustomersSettingsFeatureFlags: {
		frame: "Feature flags",
		page: ({ route, session }) => pageCall("FeatureFlags", route.orgSlug, { session }),
	},
	CustomersSettingsSources: {
		frame: "Sources",
		page: ({ route, session, nowMs, install }) =>
			pageCall("Sources", route.orgSlug, { session, nowMs, canSeedDemo: install.canSeedDemo }),
	},
	CustomersSourceDetail: {
		frame: "Source",
		page: ({ route, session, nowMs, install }) =>
			pageCall("SourceDetail", `${route.orgSlug}:${route.provider}`, {
				session,
				provider: route.provider,
				nowMs,
				backendUrl: install.apiUrl,
			}),
	},
	CustomersUnmatched: {
		frame: "Unmatched",
		page: ({ route, session }) => pageCall("Unmatched", route.orgSlug, { session }),
	},
	NotFound: {
		page: ({ route, session }) =>
			pageCall("NotFound", route.path, { path: route.path, homeHref: homeOf(session) }),
	},
}

/** A route's entry. */
const entryOf = <Tag extends RouteTag>(route: RouteOf<Tag>): Entry<Tag> =>
	// SAFETY: `Registry` maps each tag to its own `Entry`, and `route._tag` is `Tag`.
	screens[route._tag as Tag] as Entry<Tag>

export const tabOf = (route: AppRoute): AppTab | null => entryOf(route).tab ?? null

/** The page `inputs.route` draws, or `null` while what it needs is not known yet. */
export const pageOf = (inputs: PageInputs): PageCall | null =>
	// SAFETY: `inputs.route` is the route of its own tag, the entry `entryOf` looks up takes it.
	(entryOf(inputs.route).page as (inputs: PageInputs) => PageCall | null)(inputs)

/** The title of the screen a stack puts a framed page in (`Entry.frame`), or `null` for none. */
export const frameOf = (route: AppRoute): string | null => entryOf(route).frame ?? null
