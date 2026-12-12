/**
 * How the web loads and frames each page: the shared registry (`@hazel/shared-screens/app/screens`)
 * says which page a route draws and its props, on the web and the phone alike; this file is the
 * web's `PageTable`. Each page is `Component.lazy`, so it loads as its own chunk with its browser
 * Layers.
 */
import { Component, Router, type View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { ClientData, HazelApiClientLayer } from "@hazel/client-data"
import { NotFoundPage } from "@hazel/shared-screens/app/NotFoundPage"
import { drawPage, type PageTable } from "@hazel/shared-screens/app/pages"
import { RedirectPage } from "@hazel/shared-screens/app/RedirectPage"
import type { SoundSettings, ThemePreference } from "@hazel/shared-screens/app/requests"
import { type Install, type Layout, pageOf } from "@hazel/shared-screens/app/screens"
import type { Session } from "@hazel/shared-screens/app/session"
import { UnavailablePage } from "@hazel/shared-screens/app/UnavailablePage"
import { Effect, Layer, Option } from "effect"
import { apiUrl, canChooseServer, currentServer, isBuildServer, serverLabel } from "~/config/server"
import { clientData } from "~/db/client"
import { shareOrigin } from "~/utils/share-origin"
import { forgetReturnTo, readReturnTo } from "../auth/return-to"
import { readLastOrganization } from "../data/last-organization"
import { hasUpdater, isDesktop } from "../platform/desktop"
import { AppRoute, hrefOf, organizationRoute } from "../route"
import { ShellDms } from "./children"
import { pickersWebLayer } from "./pickers"
import { currentLayout } from "./viewport"
import type { AppMessage } from "./message"
import type { DesktopUpdate } from "@hazel/shared-screens/my-settings/platform"
import type { ChannelKeys } from "@hazel/shared-screens/chat/pages/channel/host"
import type { Platform as KeyboardPlatform } from "~/lib/keybindings/key-combo"
import type { Overrides } from "~/lib/keybindings/keymap"

// The `import()`s are the only references to the pages' modules: a static import undoes the split.
export const InvitePage = Component.lazy("InvitePage", () =>
	import("@hazel/shared-screens/auth/pages/invite/InvitePage").then((module) => module.InvitePage),
)

// The channel settings tabs; the section layout around them is `sections.ts`'s.
export const ChannelSettingsOverviewPage = Component.lazy("ChannelSettingsOverviewPage", () =>
	// The icon's emoji picker reads the web's storage and emoji CDN (`pickers.ts`).
	import("@hazel/shared-screens/channel-settings/pages/overview/OverviewPage").then((module) =>
		withClientData(Component.provide(module.OverviewPage, pickersWebLayer)),
	),
)
export const ChannelSettingsConnectPage = Component.lazy("ChannelSettingsConnectPage", () =>
	import("@hazel/shared-screens/channel-settings/pages/connect/ConnectPage").then((module) =>
		withClientData(module.ConnectPage),
	),
)

/** The app's one data instance, for pages that run live queries. */
const withClientData = <C extends Component.Any>(component: C) =>
	Component.provide(component, Layer.succeed(ClientData, clientData))

// The channel page, with its Files and All media tabs, loaded with its browser Layers.
export const ChannelPage = Component.lazy("ChannelPage", () =>
	import("./channel-page").then((module) => module.WebChannelPage),
)

// A channel's Files and All media as pages of their own, and its details list: where screens stack.
const filesPageServices = () =>
	Promise.all([import("./files-host"), import("./navigator")]).then(([files, navigator]) =>
		Layer.mergeAll(files.filesHostLayer, navigator.navigatorWeb, Layer.succeed(ClientData, clientData)),
	)
export const FilesPage = Component.lazy("FilesPage", () =>
	Promise.all([import("@hazel/shared-screens/chat/pages/files/FilesPage"), filesPageServices()]).then(
		([module, services]) => Component.provide(module.FilesPage, services),
	),
)
export const MediaPage = Component.lazy("MediaPage", () =>
	Promise.all([import("@hazel/shared-screens/chat/pages/files/media/MediaPage"), filesPageServices()]).then(
		([module, services]) => Component.provide(module.MediaPage, services),
	),
)
export const ChannelDetailsPage = Component.lazy("ChannelDetailsPage", () =>
	import("@hazel/shared-screens/channel-settings/ChannelDetails").then((module) =>
		withClientData(module.ChannelDetails),
	),
)

export const ChatIndexPage = Component.lazy("ChatIndexPage", () =>
	import("@hazel/shared-screens/chat/pages/ChatIndexPage").then((module) =>
		withClientData(module.ChatIndexPage),
	),
)

export const ChatDmsPage = Component.lazy("ChatDmsPage", () =>
	import("@hazel/shared-screens/chat/pages/dms/ChatDmsPage").then((module) =>
		withClientData(module.ChatDmsPage),
	),
)

// Customers settings: Signals. The editor holds its own state; its live preview seam (`preview.ts`) is
// still empty.
export const SignalsPage = Component.lazy("SignalsPage", () =>
	import("@hazel/shared-screens/customers/pages/settings/signals/SignalsPage").then((module) =>
		withClientData(module.SignalsPage),
	),
)
export const SignalRulePage = Component.lazy("SignalRulePage", () =>
	import("@hazel/shared-screens/customers/pages/settings/signals/SignalRulePage").then((module) =>
		withClientData(module.SignalRulePage),
	),
)

// The auth pages, each loaded with the web's `AuthFlows` (`auth/flows-layer.ts`).
const authFlows = () => import("../auth/flows-layer").then((module) => module.AuthFlowsLive)
export const SignInPage = Component.lazy("SignInPage", () =>
	Promise.all([import("@hazel/shared-screens/auth/pages/sign-in/SignInPage"), authFlows()]).then(
		([module, flows]) => module.SignInPage.pipe(Component.provide(flows)),
	),
)
export const RegisterPage = Component.lazy("RegisterPage", () =>
	Promise.all([import("@hazel/shared-screens/auth/pages/auth/register/RegisterPage"), authFlows()]).then(
		([module, flows]) => module.RegisterPage.pipe(Component.provide(flows)),
	),
)
export const ContinuePage = Component.lazy("ContinuePage", () =>
	Promise.all([import("@hazel/shared-screens/auth/pages/auth/continue/ContinuePage"), authFlows()]).then(
		([module, flows]) => module.ContinuePage.pipe(Component.provide(flows)),
	),
)
export const DesktopPage = Component.lazy("DesktopPage", () =>
	Promise.all([import("@hazel/shared-screens/auth/pages/auth/desktop/DesktopPage"), authFlows()]).then(
		([module, flows]) => module.DesktopPage.pipe(Component.provide(flows)),
	),
)

/**
 * The HTTP API client (`@hazel/client-data`), its config and the clipboard, for the pages that call
 * the API beside the RPCs (chat sync, an integration's page, channel integrations).
 */
const apiPageServices = () =>
	Promise.all([import("@hazel/client-data/web"), import("~/db/platform")]).then(([web, platform]) =>
		Layer.mergeAll(
			HazelApiClientLayer.pipe(
				Layer.provide(
					Layer.mergeAll(web.HttpClientWeb, platform.ClientDataConfigWeb, platform.SessionWeb),
				),
			),
			platform.ClientDataConfigWeb,
			web.UiServicesWeb,
		),
	)

// Chat sync: the list with the migration wizard, and a connection's page.
export const ChatSyncPage = Component.lazy("ChatSyncPage", () =>
	Promise.all([
		import("@hazel/shared-screens/settings/pages/chat-sync/ChatSyncPage"),
		apiPageServices(),
	]).then(([module, services]) => withClientData(module.ChatSyncPage.pipe(Component.provide(services)))),
)
export const ChatSyncConnectionPage = Component.lazy("ChatSyncConnectionPage", () =>
	Promise.all([
		import("@hazel/shared-screens/settings/pages/chat-sync/connection/ChatSyncConnectionPage"),
		apiPageServices(),
	]).then(([module, services]) =>
		withClientData(module.ChatSyncConnectionPage.pipe(Component.provide(services))),
	),
)

// An integration's page and channel settings' Integrations tab.
export const IntegrationPage = Component.lazy("IntegrationPage", () =>
	Promise.all([
		import("@hazel/shared-screens/settings/pages/integrations/detail/IntegrationPage"),
		apiPageServices(),
	]).then(([module, services]) => withClientData(module.IntegrationPage.pipe(Component.provide(services)))),
)
export const ChannelSettingsIntegrationsPage = Component.lazy("ChannelSettingsIntegrationsPage", () =>
	Promise.all([
		import("@hazel/shared-screens/channel-settings/pages/integrations/IntegrationsPage"),
		apiPageServices(),
	]).then(([module, services]) =>
		withClientData(module.ChannelIntegrationsPage.pipe(Component.provide(services))),
	),
)

// The organization settings pages, loaded together with their browser Layers.
const settingsPages = () => import("./settings-pages")
export const SettingsTeamPage = Component.lazy("SettingsTeamPage", () =>
	settingsPages().then((module) => module.SettingsTeamPage),
)
export const SettingsInvitationsPage = Component.lazy("SettingsInvitationsPage", () =>
	settingsPages().then((module) => module.SettingsInvitationsPage),
)
export const SettingsGeneralPage = Component.lazy("SettingsGeneralPage", () =>
	settingsPages().then((module) => module.SettingsGeneralPage),
)
export const SettingsDebugPage = Component.lazy("SettingsDebugPage", () =>
	settingsPages().then((module) => module.SettingsDebugPage),
)

// Settings: Groups, Custom emojis, Connect invites, inside the native settings layout.
export const SettingsGroupsPage = Component.lazy("SettingsGroupsPage", () =>
	import("@hazel/shared-screens/settings/pages/groups/GroupsPage").then((module) =>
		withClientData(module.GroupsPage),
	),
)

export const SettingsCustomEmojisPage = Component.lazy("SettingsCustomEmojisPage", () =>
	Promise.all([
		import("@hazel/shared-screens/settings/pages/custom-emojis/CustomEmojisPage"),
		import("./emoji-files"),
	]).then(([module, files]) =>
		withClientData(Component.provide(module.CustomEmojisPage, files.emojiFilesLayer)),
	),
)

export const SettingsConnectInvitesPage = Component.lazy("SettingsConnectInvitesPage", () =>
	import("@hazel/shared-screens/settings/pages/connect-invites/ConnectInvitesPage").then((module) =>
		withClientData(module.ConnectInvitesPage),
	),
)

// Settings: Integrations; the settings layout (`sections.ts`) wraps each.
export const IntegrationsPage = Component.lazy("IntegrationsPage", () =>
	import("@hazel/shared-screens/settings/pages/integrations/IntegrationsPage").then((module) =>
		withClientData(module.IntegrationsPage),
	),
)
export const InstalledAppsPage = Component.lazy("InstalledAppsPage", () =>
	import("@hazel/shared-screens/settings/pages/integrations/installed/InstalledAppsPage").then((module) =>
		withClientData(module.InstalledAppsPage),
	),
)
export const MarketplacePage = Component.lazy("MarketplacePage", () =>
	import("@hazel/shared-screens/settings/pages/integrations/marketplace/MarketplacePage").then((module) =>
		withClientData(module.MarketplacePage),
	),
)
export const YourAppsPage = Component.lazy("YourAppsPage", () =>
	import("@hazel/shared-screens/settings/pages/integrations/your-apps/YourAppsPage").then((module) =>
		withClientData(module.YourAppsPage),
	),
)

// My settings: the theme cards' web drawing loads with Appearance.
export const MySettingsAppearancePage = Component.lazy("MySettingsAppearancePage", () =>
	Promise.all([
		import("@hazel/shared-screens/my-settings/pages/appearance/AppearancePage"),
		import("../my-settings/theme-preview-extension"),
	]).then(([module]) => module.AppearancePage),
)

export const MySettingsNotificationsPage = Component.lazy("MySettingsNotificationsPage", () =>
	Promise.all([
		import("@hazel/shared-screens/my-settings/pages/notifications/NotificationsPage"),
		import("../my-settings/platform"),
	]).then(([module, platform]) =>
		withClientData(module.NotificationsPage.pipe(Component.provide(platform.notificationPreviewsLayer))),
	),
)

export const MySettingsDesktopPage = Component.lazy("MySettingsDesktopPage", () =>
	Promise.all([
		import("@hazel/shared-screens/my-settings/pages/desktop/DesktopPage"),
		import("../my-settings/platform"),
	]).then(([module, platform]) =>
		module.DesktopSettingsPage.pipe(Component.provide(platform.desktopAppLayer)),
	),
)

// My settings, loaded together with their browser Layers and extensions.
const mySettingsPages = () => import("./my-settings-pages")
export const MySettingsProfilePage = Component.lazy("MySettingsProfilePage", () =>
	mySettingsPages().then((module) => module.MySettingsProfile),
)
export const MySettingsAgentsPage = Component.lazy("MySettingsAgentsPage", () =>
	mySettingsPages().then((module) => module.MySettingsAgents),
)
export const MySettingsKeybindsPage = Component.lazy("MySettingsKeybindsPage", () =>
	mySettingsPages().then((module) => module.MySettingsKeybinds),
)
export const MySettingsLinkedAccountsPage = Component.lazy("MySettingsLinkedAccountsPage", () =>
	mySettingsPages().then((module) => module.MySettingsLinkedAccounts),
)

// The Customers pages, each on the app's data instance.
export const CustomersOverviewPage = Component.lazy("CustomersOverviewPage", () =>
	import("@hazel/shared-screens/customers/pages/OverviewPage").then((module) =>
		withClientData(module.OverviewPage),
	),
)
export const SupportReportPage = Component.lazy("SupportReportPage", () =>
	import("@hazel/shared-screens/customers/pages/support/SupportReportPage").then(
		(module) => module.SupportReportPage,
	),
)

// Needs attention, with the web's queue keyboard and clipboard.
const customersQueueLayers = () =>
	Promise.all([import("../customers/queue-keyboard"), import("@hazel/client-data/web")]).then(
		([keyboard, web]) => Layer.mergeAll(keyboard.QueueKeyboardWeb, web.UiServicesWeb),
	)
export const AttentionPage = Component.lazy("AttentionPage", () =>
	Promise.all([
		import("@hazel/shared-screens/customers/pages/attention/AttentionPage"),
		customersQueueLayers(),
	]).then(([module, layers]) => withClientData(module.AttentionPage).pipe(Component.provide(layers))),
)

// The customers list: the queue keyboard, and the CSV export as a browser download.
export const CustomersListPage = Component.lazy("CustomersListPage", () =>
	Promise.all([import("@hazel/shared-screens/customers/pages/list/ListPage"), customersQueueLayers()]).then(
		([module, layers]) =>
			withClientData(module.ListPage).pipe(
				Component.provide(
					Layer.mergeAll(
						layers,
						Layer.succeed(module.SaveTextFile, {
							save: ({ filename, text, type }) =>
								Effect.sync(() => {
									const url = URL.createObjectURL(new Blob([text], { type }))
									const link = document.createElement("a")
									link.href = url
									link.download = filename
									link.click()
									URL.revokeObjectURL(url)
								}),
						}),
					),
				),
			),
	),
)

// The Support inbox, on the same queue keyboard.
export const CustomersInboxPage = Component.lazy("CustomersInboxPage", () =>
	Promise.all([
		import("@hazel/shared-screens/customers/pages/inbox/InboxPage"),
		customersQueueLayers(),
	]).then(([module, layers]) => withClientData(module.InboxPage).pipe(Component.provide(layers))),
)

/** The browser's clipboard, haptics and share sheet, for pages that copy (the customer page). */
const webUiServices = () => import("@hazel/client-data/web/ui-services").then((web) => web.UiServicesWeb)

export const CustomerDetailPage = Component.lazy("CustomerDetailPage", () =>
	Promise.all([import("@hazel/shared-screens/customers/pages/CustomerDetailPage"), webUiServices()]).then(
		([module, services]) => withClientData(module.CustomerDetailPage).pipe(Component.provide(services)),
	),
)

export const CustomersSourcesPage = Component.lazy("CustomersSourcesPage", () =>
	import("@hazel/shared-screens/customers/pages/settings/sources/SourcesPage").then((module) =>
		withClientData(module.SourcesPage),
	),
)

// The pages that borrow the auth frame (join, OAuth consent, bot install).
export const JoinPage = Component.lazy("JoinPage", () =>
	import("@hazel/shared-screens/auth/pages/join/JoinPage").then((module) => module.JoinPage),
)
export const OAuthAuthorizePage = Component.lazy("OAuthAuthorizePage", () =>
	// The consent API (`agentAccessLayer`, shared with the phone) on the app's HTTP API client.
	Promise.all([
		import("@hazel/shared-screens/auth/pages/oauth/authorize/OAuthAuthorizePage"),
		import("@hazel/shared-screens/auth/pages/oauth/authorize/agent-access"),
		apiPageServices(),
	]).then(([module, access, services]) =>
		module.OAuthAuthorizePage.pipe(
			Component.provide(access.agentAccessLayer.pipe(Layer.provideMerge(services))),
		),
	),
)
export const BotInstallPage = Component.lazy("BotInstallPage", () =>
	import("@hazel/shared-screens/auth/pages/oauth/bot-install/BotInstallPage").then((module) =>
		withClientData(module.BotInstallPage),
	),
)

// Onboarding: the flow and its steps, with the time zone step's globe and cities drawn
// for the web, the API client the import step's migration wizard calls, and the tab's storage.
export const OnboardingPage = Component.lazy("OnboardingPage", () =>
	Promise.all([
		import("@hazel/shared-screens/onboarding/pages/onboarding/OnboardingPage"),
		apiPageServices(),
		import("~/lib/platform-storage/web-storage"),
		import("../onboarding/timezone-extension"),
	]).then(([module, services, storage]) =>
		withClientData(
			module.OnboardingPage.pipe(
				// The answers kept across the import step's OAuth round trip live as long as the tab.
				Component.provide(Layer.merge(services, storage.sessionStorageLayer)),
			),
		),
	),
)

// Onboarding's setup step for a new workspace: the shared create form, centered.
export const OnboardingSetupOrganizationPage = Component.lazy("OnboardingSetupOrganizationPage", () =>
	import("@hazel/shared-screens/onboarding/pages/setup-organization/SetupOrganizationPage").then(
		(module) => module.SetupOrganizationPage,
	),
)

/** A push of `route` on the shell's Router, from a page's host callback. */
const withPush = <A, E, R>(build: (push: (route: AppRoute) => void) => Layer.Layer<A, E, R>) =>
	Layer.unwrap(
		Effect.map(Effect.service(Router.Router), (router) =>
			build((route) => {
				Effect.runFork(router.push(route))
			}),
		),
	)

// The inbox: its shared wiring (`notifications/hosted`) on the web's Router and data.
export const NotificationsPage = Component.lazy("NotificationsPage", () =>
	Promise.all([import("@hazel/shared-screens/notifications/hosted"), import("./navigator")]).then(
		([page, navigator]) =>
			Component.provide(
				page.HostedNotificationsPage,
				Layer.mergeAll(navigator.navigatorWeb, Layer.succeed(ClientData, clientData)),
			),
	),
)

/** `/`: this device's remembered page and organization, and the redirect on the shell's Router. */
export const RootPage = Component.lazy("RootPage", () =>
	Promise.all([import("@hazel/shared-screens/org/pages/RootPage"), import("./navigator")]).then(
		([page, navigator]) =>
			Component.provide(
				page.RootPage,
				Layer.mergeAll(
					Layer.succeed(ClientData, clientData),
					page.ReadRootRemembered.layerWith(
						Effect.all({ returnTo: readReturnTo, lastOrganizationId: readLastOrganization }),
					),
					page.RedirectFromRoot.layerOn({
						layout: Effect.sync(currentLayout),
						forgetReturnTo,
					}).pipe(Layer.provide(navigator.navigatorWeb)),
				),
			),
	),
)

export const MorePage = Component.lazy("MorePage", () =>
	import("@hazel/shared-screens/org/pages/more/MorePage").then((module) => module.MorePage),
)

export const ProfilePage = Component.lazy("ProfilePage", () =>
	import("@hazel/shared-screens/org/pages/profile/ProfilePage").then((module) =>
		withClientData(module.ProfilePage),
	),
)

// The organization picker: the org switcher's query and `SwitchOrganization`, and the create form.
export const SelectOrganizationPage = Component.lazy("SelectOrganizationPage", () =>
	Promise.all([
		import("@hazel/shared-screens/org/pages/select-organization/SelectOrganizationPage"),
		import("@hazel/shared-screens/org/components/CreateWorkspace"),
		import("@hazel/shared-screens/shell/Chrome"),
	]).then(([page, create, chrome]) =>
		Component.provide(
			page.SelectOrganizationPage,
			Layer.mergeAll(
				Layer.succeed(ClientData, clientData),
				create.CreateOrganization.layer,
				withPush((push) =>
					chrome.SwitchOrganization.layerWith((id, slug) =>
						push(organizationRoute({ id, slug }, currentLayout())),
					),
				),
			),
		),
	),
)

// The member directory: DMs are found in the synced rows; email copies through the clipboard.
export const HomePage = Component.lazy("HomePage", () =>
	Promise.all([
		import("@hazel/shared-screens/org/pages/HomePage"),
		import("@hazel/client-data/web/ui-services"),
	]).then(([page, web]) =>
		Component.provide(
			page.HomePage,
			Layer.mergeAll(page.FindMemberDm.layer, page.CopyEmail.layer).pipe(
				Layer.provideMerge(Layer.mergeAll(Layer.succeed(ClientData, clientData), web.UiServicesWeb)),
			),
		),
	),
)

// The Customers settings pages, each on the app's data.
export const CustomersSettingsPlansPage = Component.lazy("CustomersSettingsPlansPage", () =>
	import("@hazel/shared-screens/customers/pages/settings/plans/PlansPage").then((module) =>
		withClientData(module.PlansPage),
	),
)
export const CustomersSettingsFeatureFlagsPage = Component.lazy("CustomersSettingsFeatureFlagsPage", () =>
	import("@hazel/shared-screens/customers/pages/settings/feature-flags/FeatureFlagsPage").then((module) =>
		withClientData(module.FeatureFlagsPage),
	),
)
export const CustomersSourceDetailPage = Component.lazy("CustomersSourceDetailPage", () =>
	Promise.all([
		import("@hazel/shared-screens/customers/pages/settings/sources/SourceDetailPage"),
		webUiServices(),
	]).then(([module, services]) =>
		withClientData(module.SourceDetailPage).pipe(Component.provide(services)),
	),
)
export const CustomersUnmatchedPage = Component.lazy("CustomersUnmatchedPage", () =>
	import("@hazel/shared-screens/customers/pages/settings/unmatched/UnmatchedPage").then((module) =>
		withClientData(module.UnmatchedPage),
	),
)
export const CustomersSettingsSlaPage = Component.lazy("CustomersSettingsSlaPage", () =>
	import("@hazel/shared-screens/customers/pages/settings/sla/SlaPage").then((module) =>
		withClientData(module.SlaPage),
	),
)

/** What a route's page reads: the shared inputs (`app/screens`), and the web's own state. */
export interface NativeInputs {
	readonly route: AppRoute
	readonly session: Session
	/** The shell's layout (stacked under `(max-width: 47.999rem)`), and its clock. */
	readonly layout: Layout
	readonly nowMs: number
	/** The app's theme and notification sounds, which my settings change through the app. */
	readonly theme: ThemePreference
	readonly soundSettings: SoundSettings
	/** The desktop app's update state (`platform/updates.ts`). */
	readonly desktopUpdate: DesktopUpdate
	/** The user's keys for the channel page's shortcuts. */
	readonly channelKeys: ChannelKeys
	/** A modal or the command palette holds the keyboard. */
	readonly isOverlayOpen: boolean
	/** The app's install: its CDN and link preview worker. */
	readonly cdnUrl: string
	readonly linkPreviewUrl: string
	/** The user's keybinding overrides and the keyboard's platform, which Keybinds changes. */
	readonly keybindingOverrides: Overrides
	readonly keyboardPlatform: KeyboardPlatform
	/** Shown while the page's chunk loads, and if the load fails. */
	readonly fallback: (failed: boolean) => View.Content<AppMessage, any>
}

type H = Html.H<AppMessage>
type Content = View.Content<AppMessage, any>

/** An auth-framed page fills the window, as today's `h-dvh` frame did (`centered` is `min-height: 100%`). */
const fillWindow = (h: H, page: Content) => h.div.class("h-dvh").children(page)

/**
 * A settings page's column (today's `pageLayout`): the cards 24px apart in the app's side gutter,
 * as `sections.ts` draws it for the integration pages.
 */
// HAZEL-GAP(p4-section-scroll-column): the gutter is the frame's own markup, no primitive pads only the sides.
const settingsColumn = (h: H, page: Content) => h.div.class("flex flex-col gap-6 px-4 lg:px-8").children(page)

// HAZEL-GAP(p4-section-scroll-column): a section page's side gutter (today's `pageLayout`,
// `px-4 lg:px-8`) is the frame's markup, as the channel settings header's in `sections.ts`.
const sectionGutter = (h: H, page: Content) => h.div.class("px-4 lg:px-8").children(page)

// HAZEL-GAP(p4-section-scroll-column): today's customers settings page scrolls itself in a centred
// `max-w-6xl` column (`settingsPage`); a customers layout of its own is meant to take this over.
const customersSettingsColumn = (h: H, page: Content) =>
	h.div
		.class("h-full overflow-y-auto")
		.children(h.div.class("mx-auto flex w-full max-w-6xl flex-col px-4 py-6 lg:px-8").children(page))

/**
 * A Customers page's column, as today's page drew it (`h-full overflow-y-auto`, then a centred
 * `max-w-*` column with `px-4 py-6 lg:px-8`): the frame's markup until a screen surface says it.
 */
// HAZEL-GAP(p4-screen-page-column): no primitive scrolls a page under a centred, padded column.
const customersColumn = (h: H, id: string, width: "max-w-6xl" | "max-w-7xl", page: Content) =>
	h.div
		.attr("data-native-page", id)
		.class("h-full overflow-y-auto")
		.children(h.div.class(`mx-auto w-full ${width} px-4 py-6 lg:px-8`).children(page))

// HAZEL-GAP(p4-channel-column): the channel page fills the window as today's page and its holes did:
// its column (the header, the tabs, the list over the composer) and the thread panel's list over its
// composer take the height that is left; no primitive fills a column. Parts by their `data-hz-key`.
// Tailwind reads the classes from the source: each is written out in full.
const CHANNEL_FRAME = [
	// A phone's shell sizes the page; the desktop's is the window.
	"relative flex h-full min-h-0 flex-col md:h-dvh [&>[data-hz]]:min-h-0 [&>[data-hz]]:flex-1",
	"[&_[data-hz-key=channel-header]]:min-h-14 [&_[data-hz-key=channel-header]]:shrink-0",
	// Today's tab strip: the list's own `px-4` gutter, no room for a panel under it.
	"[&_[data-hz-key=channel-tabs]]:shrink-0 [&_[data-hz-key=channel-tabs]]:gap-0! [&_[data-hz-key=channel-tabs]>[data-hz-part=bar]]:px-4! [&_[data-hz-key=channel-tabs]>[data-hz-part=bar]]:pb-1! [&_[data-hz-key=channel-tabs]_[data-hz-part=tab]]:gap-2! md:[&_[data-hz-key=channel-tabs]_[data-hz-part=tabLabel]]:leading-6!",
	"[&_[data-hz-key=channel-list]]:relative [&_[data-hz-key=channel-list]]:min-h-0 [&_[data-hz-key=channel-list]]:flex-1 [&_[data-hz-key=channel-list]]:overflow-hidden",
	"[&_[data-hz-key=channel-list]>[data-hz]]:min-h-0 [&_[data-hz-key=channel-list]>[data-hz]]:flex-1",
	"[&_[data-hz-key=channel-composer]]:relative [&_[data-hz-key=channel-composer]]:shrink-0 [&_[data-hz-key=channel-composer]]:px-4! [&_[data-hz-key=channel-composer]]:pt-2.5! [&_[data-hz-key=channel-composer]]:pb-4!",
	"[&_[data-hz-key=channel-files]]:min-h-0 [&_[data-hz-key=channel-files]]:flex-1",
	"[&_[data-hz-key=channel-files]>[data-hz]]:min-h-0 [&_[data-hz-key=channel-files]>[data-hz]]:flex-1",
	"[&_[data-hz-key=channel-join]]:min-h-0 [&_[data-hz-key=channel-join]]:flex-1 [&_[data-hz-key=channel-join]]:items-center [&_[data-hz-key=channel-join]]:justify-center [&_[data-hz-key=channel-join]]:p-8!",
	// The thread panel keeps its width, the channel keeps its 400px (today's `max-width: calc(100% - 400px)`).
	"md:[&_[data-hz-key=channel-split]>[data-hz-slot=detail]]:shrink-0! md:[&_[data-hz-key=channel-split]>[data-hz-slot=detail]]:max-w-[calc(100%-400px)]!",
	// The thread panel: its screen's content is the list over the composer.
	"[&_[data-hz-key=thread-panel]]:h-full [&_[data-hz-key=thread-panel]]:min-h-0",
	"[&_[data-hz-key=thread-panel]>[data-hz-part=content]]:flex [&_[data-hz-key=thread-panel]>[data-hz-part=content]]:min-h-0 [&_[data-hz-key=thread-panel]>[data-hz-part=content]]:flex-1 [&_[data-hz-key=thread-panel]>[data-hz-part=content]]:flex-col",
	"[&_[data-hz-key=thread-list]]:min-h-0 [&_[data-hz-key=thread-list]]:flex-1 [&_[data-hz-key=thread-list]]:overflow-hidden",
	"[&_[data-hz-key=thread-list]>[data-hz]]:min-h-0 [&_[data-hz-key=thread-list]>[data-hz]]:flex-1",
	"[&_[data-hz-key=thread-composer]]:relative [&_[data-hz-key=thread-composer]]:shrink-0 [&_[data-hz-key=thread-composer]]:px-4! [&_[data-hz-key=thread-composer]]:pt-2.5! [&_[data-hz-key=thread-composer]]:pb-4!",
].join(" ")

/** The install as the shared registry reads it: this origin's web app, and the build's flags. */
const installOf = (inputs: NativeInputs): Install => ({
	cdnUrl: inputs.cdnUrl,
	linkPreviewUrl: inputs.linkPreviewUrl,
	appOrigin: shareOrigin(),
	apiUrl: apiUrl(),
	production: import.meta.env.PROD,
	canSeedDemo: import.meta.env.DEV,
	server: canChooseServer() ? { label: serverLabel(currentServer()), isDefault: isBuildServer() } : null,
	browser: true,
})

/**
 * How the web draws each page the shared registry names: a lazy chunk with its browser Layers, in
 * the frame's markup, with the web's own props (`HostProps`).
 */
const webPages = (h: H, inputs: NativeInputs): PageTable<Content | null> => {
	const fallback = (result: { readonly _tag: string }) => inputs.fallback(result._tag === "Failure")
	return {
		Redirect: ({ key, props }) => RedirectPage(h, { key, props }),
		NotFound: ({ key, props }) => NotFoundPage(h, { key, props }),
		Unavailable: ({ key, props }) => UnavailablePage(h, { key, props }),
		Root: ({ key, props }) => RootPage(h, { key, props, fallback }),
		SignIn: ({ key, props }) => fillWindow(h, SignInPage(h, { key, props, fallback })),
		Register: ({ key, props }) => fillWindow(h, RegisterPage(h, { key, props, fallback })),
		Continue: ({ key, props }) => fillWindow(h, ContinuePage(h, { key, props, fallback })),
		AuthDesktop: ({ key, props }) => fillWindow(h, DesktopPage(h, { key, props, fallback })),
		Invite: ({ key, props }) => fillWindow(h, InvitePage(h, { key, props, fallback })),
		Join: ({ key, props }) => fillWindow(h, JoinPage(h, { key, props, fallback })),
		OAuthAuthorize: ({ key, props }) => fillWindow(h, OAuthAuthorizePage(h, { key, props, fallback })),
		BotInstall: ({ key, props }) => fillWindow(h, BotInstallPage(h, { key, props, fallback })),
		Onboarding: ({ key, props }) => fillWindow(h, OnboardingPage(h, { key, props, fallback })),
		SetupOrganization: ({ key, props }) =>
			fillWindow(h, OnboardingSetupOrganizationPage(h, { key, props, fallback })),
		SelectOrganization: ({ key, props }) =>
			fillWindow(h, SelectOrganizationPage(h, { key, props, fallback })),
		// A phone-sized frame shows the shell's own channel list (`app/view.ts`).
		ChannelList: () => null,
		ChatIndex: ({ key, props }) => ChatIndexPage(h, { key, props, fallback }),
		// As today's hole: the screen keeps its content's height, so compose follows the last row.
		DmsList: ({ key, props }) => h.div.children(ShellDms(h, { key, props })),
		DmsCards: ({ key, props }) => ChatDmsPage(h, { key, props, fallback }),
		// The native app's channel screen; the browser draws the channel page (`ChannelPage`).
		ChannelScreen: () => null,
		ChannelPage: ({ key, props }) =>
			h.div.class(CHANNEL_FRAME).children(
				ChannelPage(h, {
					key,
					props: { ...props, keys: inputs.channelKeys, overlayOpen: inputs.isOverlayOpen },
					fallback,
				}),
			),
		Files: ({ key, props }) => FilesPage(h, { key, props, fallback }),
		Media: ({ key, props }) => MediaPage(h, { key, props, fallback }),
		Inbox: ({ key, props }) => NotificationsPage(h, { key, props, fallback }),
		Home: ({ key, props }) => HomePage(h, { key, props, fallback }),
		More: ({ key, props }) => MorePage(h, { key, props, fallback }),
		Profile: ({ key, props }) => ProfilePage(h, { key, props, fallback }),
		ChannelDetails: ({ key, props }) =>
			ChannelDetailsPage(h, {
				key,
				props: {
					...props,
					backHref: hrefOf(
						AppRoute.ChatChannel({ orgSlug: props.orgSlug, channelId: props.channelId }),
					),
				},
				fallback,
			}),
		ChannelOverview: ({ key, props }) =>
			sectionGutter(h, ChannelSettingsOverviewPage(h, { key, props, fallback })),
		ChannelIntegrations: ({ key, props }) =>
			sectionGutter(h, ChannelSettingsIntegrationsPage(h, { key, props, fallback })),
		ChannelConnect: ({ key, props }) =>
			sectionGutter(h, ChannelSettingsConnectPage(h, { key, props, fallback })),
		SettingsGeneral: ({ key, props }) =>
			settingsColumn(h, SettingsGeneralPage(h, { key, props, fallback })),
		Team: ({ key, props }) => settingsColumn(h, SettingsTeamPage(h, { key, props, fallback })),
		Invitations: ({ key, props }) =>
			settingsColumn(h, SettingsInvitationsPage(h, { key, props, fallback })),
		Debug: ({ key, props }) => SettingsDebugPage(h, { key, props, fallback }),
		Groups: ({ key, props }) => SettingsGroupsPage(h, { key, props, fallback }),
		CustomEmojis: ({ key, props }) => SettingsCustomEmojisPage(h, { key, props, fallback }),
		ConnectInvites: ({ key, props }) => SettingsConnectInvitesPage(h, { key, props, fallback }),
		ChatSync: ({ key, props }) => ChatSyncPage(h, { key, props, fallback }),
		ChatSyncConnection: ({ key, props }) => ChatSyncConnectionPage(h, { key, props, fallback }),
		Integrations: ({ key, props }) => IntegrationsPage(h, { key, props, fallback }),
		InstalledApps: ({ key, props }) => InstalledAppsPage(h, { key, props, fallback }),
		Marketplace: ({ key, props }) => MarketplacePage(h, { key, props, fallback }),
		YourApps: ({ key, props }) => YourAppsPage(h, { key, props, fallback }),
		Integration: ({ key, props }) => IntegrationPage(h, { key, props, fallback }),
		Appearance: ({ key, props }) =>
			sectionGutter(h, MySettingsAppearancePage(h, { key, props, fallback })),
		NotificationSettings: ({ key, props }) =>
			sectionGutter(h, MySettingsNotificationsPage(h, { key, props, fallback })),
		DesktopSettings: ({ key }) =>
			sectionGutter(
				h,
				MySettingsDesktopPage(h, {
					key,
					props: { hasAutostart: isDesktop, hasUpdates: hasUpdater, update: inputs.desktopUpdate },
					fallback,
				}),
			),
		Keybinds: ({ key }) =>
			sectionGutter(
				h,
				MySettingsKeybindsPage(h, {
					key,
					props: { overrides: inputs.keybindingOverrides, platform: inputs.keyboardPlatform },
					fallback,
				}),
			),
		MyProfile: ({ key, props }) => sectionGutter(h, MySettingsProfilePage(h, { key, props, fallback })),
		Agents: ({ key, props }) => sectionGutter(h, MySettingsAgentsPage(h, { key, props, fallback })),
		LinkedAccounts: ({ key, props }) =>
			sectionGutter(h, MySettingsLinkedAccountsPage(h, { key, props, fallback })),
		CustomersOverview: ({ key, props }) =>
			customersColumn(
				h,
				"customers-overview",
				"max-w-6xl",
				CustomersOverviewPage(h, { key, props, fallback }),
			),
		CustomerDetail: ({ key, props }) => CustomerDetailPage(h, { key, props, fallback }),
		SupportReport: ({ key, props }) =>
			customersColumn(
				h,
				"customers-support",
				"max-w-7xl",
				SupportReportPage(h, { key, props, fallback }),
			),
		Attention: ({ key, props }) => AttentionPage(h, { key, props, fallback }),
		CustomersList: ({ key, props }) => CustomersListPage(h, { key, props, fallback }),
		CustomersInbox: ({ key, props }) => CustomersInboxPage(h, { key, props, fallback }),
		Signals: ({ key, props }) => SignalsPage(h, { key, props, fallback }),
		SignalRule: ({ key, props }) => SignalRulePage(h, { key, props, fallback }),
		Plans: ({ key, props }) =>
			customersSettingsColumn(h, CustomersSettingsPlansPage(h, { key, props, fallback })),
		FeatureFlags: ({ key, props }) =>
			customersSettingsColumn(h, CustomersSettingsFeatureFlagsPage(h, { key, props, fallback })),
		Sources: ({ key, props }) => CustomersSourcesPage(h, { key, props, fallback }),
		SourceDetail: ({ key, props }) =>
			customersSettingsColumn(h, CustomersSourceDetailPage(h, { key, props, fallback })),
		Unmatched: ({ key, props }) =>
			customersSettingsColumn(h, CustomersUnmatchedPage(h, { key, props, fallback })),
		Sla: ({ key, props }) =>
			customersSettingsColumn(h, CustomersSettingsSlaPage(h, { key, props, fallback })),
	}
}

/** The route's page (`app/screens`), drawn the web's way. */
export const nativePageOf = (h: H, inputs: NativeInputs): Content | null => {
	const call = pageOf({
		route: inputs.route,
		session: inputs.session,
		layout: inputs.layout,
		nowMs: inputs.nowMs,
		install: installOf(inputs),
		theme: inputs.theme,
		soundSettings: inputs.soundSettings,
	})
	// What the page needs is not known yet (the session's organization): the loader meanwhile.
	return call === null ? inputs.fallback(false) : drawPage(webPages(h, inputs), call)
}
