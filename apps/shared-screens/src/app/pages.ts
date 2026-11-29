// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * Every page the app draws, by name, with the props the route registry (`./screens`) gives it. The
 * registry says which page a route draws on every host; each host only says how it loads one (the
 * phone's are in its bundle, the web's are lazy chunks with their browser Layers) in a `PageTable`.
 *
 * Only types come from the pages here, so the web keeps each page in its own chunk. A prop a host
 * adds from its own state (the web's keyboard, the desktop's updater) is left out of the shared
 * props and named beside its page.
 */
import type { Component } from "@effect/ui"
import type { HostedChannelSidebar } from "../channel-sidebar/hosted"
import type { ChannelDetails } from "../channel-settings/ChannelDetails"
import type { ConnectPage } from "../channel-settings/pages/connect/ConnectPage"
import type { ChannelIntegrationsPage } from "../channel-settings/pages/integrations/IntegrationsPage"
import type { OverviewPage as ChannelOverviewPage } from "../channel-settings/pages/overview/OverviewPage"
import type { ChannelScreen } from "../chat/ChannelScreen"
import type { ChatIndexPage } from "../chat/pages/ChatIndexPage"
import type { ChannelPage } from "../chat/pages/channel/ChannelPage"
import type { ChatDmsPage } from "../chat/pages/dms/ChatDmsPage"
import type { FilesPage } from "../chat/pages/files/FilesPage"
import type { MediaPage } from "../chat/pages/files/media/MediaPage"
import type { ContinuePage } from "../auth/pages/auth/continue/ContinuePage"
import type { DesktopPage as AuthDesktopPage } from "../auth/pages/auth/desktop/DesktopPage"
import type { RegisterPage } from "../auth/pages/auth/register/RegisterPage"
import type { InvitePage } from "../auth/pages/invite/InvitePage"
import type { JoinPage } from "../auth/pages/join/JoinPage"
import type { OAuthAuthorizePage } from "../auth/pages/oauth/authorize/OAuthAuthorizePage"
import type { BotInstallPage } from "../auth/pages/oauth/bot-install/BotInstallPage"
import type { SignInPage } from "../auth/pages/sign-in/SignInPage"
import type { AttentionPage } from "../customers/pages/attention/AttentionPage"
import type { CustomerDetailPage } from "../customers/pages/CustomerDetailPage"
import type { InboxPage as CustomersInboxPage } from "../customers/pages/inbox/InboxPage"
import type { ListPage as CustomersListPage } from "../customers/pages/list/ListPage"
import type { OverviewPage as CustomersOverviewPage } from "../customers/pages/OverviewPage"
import type { FeatureFlagsPage } from "../customers/pages/settings/feature-flags/FeatureFlagsPage"
import type { PlansPage } from "../customers/pages/settings/plans/PlansPage"
import type { SignalRulePage } from "../customers/pages/settings/signals/SignalRulePage"
import type { SignalsPage } from "../customers/pages/settings/signals/SignalsPage"
import type { SlaPage } from "../customers/pages/settings/sla/SlaPage"
import type { SourceDetailPage } from "../customers/pages/settings/sources/SourceDetailPage"
import type { SourcesPage } from "../customers/pages/settings/sources/SourcesPage"
import type { UnmatchedPage } from "../customers/pages/settings/unmatched/UnmatchedPage"
import type { SupportReportPage } from "../customers/pages/support/SupportReportPage"
import type { HostedDms } from "../dms/hosted"
import type { AgentsPage } from "../my-settings/pages/agents/AgentsPage"
import type { AppearancePage } from "../my-settings/pages/appearance/AppearancePage"
import type { DesktopSettingsPage } from "../my-settings/pages/desktop/DesktopPage"
import type { KeybindsPage } from "../my-settings/pages/keybinds/KeybindsPage"
import type { LinkedAccountsPage } from "../my-settings/pages/linked-accounts/LinkedAccountsPage"
import type { NotificationsPage as NotificationSettingsPage } from "../my-settings/pages/notifications/NotificationsPage"
import type { ProfilePage as MyProfilePage } from "../my-settings/pages/profile/ProfilePage"
import type { HostedNotificationsPage } from "../notifications/hosted"
import type { OnboardingPage } from "../onboarding/pages/onboarding/OnboardingPage"
import type { SetupOrganizationPage } from "../onboarding/pages/setup-organization/SetupOrganizationPage"
import type { HomePage } from "../org/pages/HomePage"
import type { MorePage } from "../org/pages/more/MorePage"
import type { ProfilePage } from "../org/pages/profile/ProfilePage"
import type { RootPage } from "../org/pages/RootPage"
import type { SelectOrganizationPage } from "../org/pages/select-organization/SelectOrganizationPage"
import type { ChatSyncConnectionPage } from "../settings/pages/chat-sync/connection/ChatSyncConnectionPage"
import type { ChatSyncPage } from "../settings/pages/chat-sync/ChatSyncPage"
import type { ConnectInvitesPage } from "../settings/pages/connect-invites/ConnectInvitesPage"
import type { CustomEmojisPage } from "../settings/pages/custom-emojis/CustomEmojisPage"
import type { DebugPage } from "../settings/pages/debug/DebugPage"
import type { GeneralPage } from "../settings/pages/general/GeneralPage"
import type { GroupsPage } from "../settings/pages/groups/GroupsPage"
import type { IntegrationPage } from "../settings/pages/integrations/detail/IntegrationPage"
import type { InstalledAppsPage } from "../settings/pages/integrations/installed/InstalledAppsPage"
import type { IntegrationsPage } from "../settings/pages/integrations/IntegrationsPage"
import type { MarketplacePage } from "../settings/pages/integrations/marketplace/MarketplacePage"
import type { YourAppsPage } from "../settings/pages/integrations/your-apps/YourAppsPage"
import type { InvitationsPage } from "../settings/pages/invitations/InvitationsPage"
import type { TeamPage } from "../settings/pages/team/TeamPage"
import type { NotFoundPage } from "./NotFoundPage"
import type { RedirectPage } from "./RedirectPage"
import type { UnavailablePage } from "./UnavailablePage"

type P<C> = Component.Props<C>

/** The props a host adds itself, by page: its own state, which no other host has. */
export interface HostProps {
	/** The web's shortcuts and whether a modal holds the keyboard. */
	readonly ChannelPage: "keys" | "overlayOpen"
	/** The user's overrides and the keyboard's platform, which the web keeps. */
	readonly Keybinds: "overrides" | "platform"
	/** The desktop app's autostart and updater. */
	readonly DesktopSettings: "hasAutostart" | "hasUpdates" | "update"
	/** The install the web's sign-in may change (the desktop app's server picker). */
	readonly SignIn: "initialServer"
}

type Shared<Name extends string, Props> = Name extends keyof HostProps ? Omit<Props, HostProps[Name]> : Props

interface AllProps {
	// The app's own
	readonly Redirect: P<typeof RedirectPage>
	readonly NotFound: P<typeof NotFoundPage>
	readonly Unavailable: P<typeof UnavailablePage>
	readonly Root: P<typeof RootPage>
	// Auth
	readonly SignIn: P<typeof SignInPage>
	readonly Register: P<typeof RegisterPage>
	readonly Continue: P<typeof ContinuePage>
	readonly AuthDesktop: P<typeof AuthDesktopPage>
	readonly Invite: P<typeof InvitePage>
	readonly Join: P<typeof JoinPage>
	readonly OAuthAuthorize: P<typeof OAuthAuthorizePage>
	readonly BotInstall: P<typeof BotInstallPage>
	readonly Onboarding: P<typeof OnboardingPage>
	readonly SetupOrganization: P<typeof SetupOrganizationPage>
	readonly SelectOrganization: P<typeof SelectOrganizationPage>
	// Chat
	readonly ChannelList: P<typeof HostedChannelSidebar>
	readonly ChatIndex: P<typeof ChatIndexPage>
	readonly DmsList: P<typeof HostedDms>
	readonly DmsCards: P<typeof ChatDmsPage>
	readonly ChannelScreen: P<typeof ChannelScreen>
	readonly ChannelPage: P<typeof ChannelPage>
	readonly Files: P<typeof FilesPage>
	readonly Media: P<typeof MediaPage>
	readonly Inbox: P<typeof HostedNotificationsPage>
	// Organization
	readonly Home: P<typeof HomePage>
	readonly More: P<typeof MorePage>
	readonly Profile: P<typeof ProfilePage>
	// Channel settings
	readonly ChannelDetails: P<typeof ChannelDetails>
	readonly ChannelOverview: P<typeof ChannelOverviewPage>
	readonly ChannelIntegrations: P<typeof ChannelIntegrationsPage>
	readonly ChannelConnect: P<typeof ConnectPage>
	// Workspace settings
	readonly SettingsGeneral: P<typeof GeneralPage>
	readonly Team: P<typeof TeamPage>
	readonly Invitations: P<typeof InvitationsPage>
	readonly Debug: P<typeof DebugPage>
	readonly Groups: P<typeof GroupsPage>
	readonly CustomEmojis: P<typeof CustomEmojisPage>
	readonly ConnectInvites: P<typeof ConnectInvitesPage>
	readonly ChatSync: P<typeof ChatSyncPage>
	readonly ChatSyncConnection: P<typeof ChatSyncConnectionPage>
	readonly Integrations: P<typeof IntegrationsPage>
	readonly InstalledApps: P<typeof InstalledAppsPage>
	readonly Marketplace: P<typeof MarketplacePage>
	readonly YourApps: P<typeof YourAppsPage>
	readonly Integration: P<typeof IntegrationPage>
	// My settings
	readonly Appearance: P<typeof AppearancePage>
	readonly NotificationSettings: P<typeof NotificationSettingsPage>
	readonly DesktopSettings: P<typeof DesktopSettingsPage>
	readonly Keybinds: P<typeof KeybindsPage>
	readonly MyProfile: P<typeof MyProfilePage>
	readonly Agents: P<typeof AgentsPage>
	readonly LinkedAccounts: P<typeof LinkedAccountsPage>
	// Customers
	readonly CustomersOverview: P<typeof CustomersOverviewPage>
	readonly CustomerDetail: P<typeof CustomerDetailPage>
	readonly SupportReport: P<typeof SupportReportPage>
	readonly Attention: P<typeof AttentionPage>
	readonly CustomersList: P<typeof CustomersListPage>
	readonly CustomersInbox: P<typeof CustomersInboxPage>
	readonly Signals: P<typeof SignalsPage>
	readonly SignalRule: P<typeof SignalRulePage>
	readonly Plans: P<typeof PlansPage>
	readonly FeatureFlags: P<typeof FeatureFlagsPage>
	readonly Sources: P<typeof SourcesPage>
	readonly SourceDetail: P<typeof SourceDetailPage>
	readonly Unmatched: P<typeof UnmatchedPage>
	readonly Sla: P<typeof SlaPage>
}

export type PageName = keyof AllProps

/** A page's props as the registry gives them (without the host's own, `HostProps`). */
export type PageProps = { readonly [Name in PageName]: Shared<Name, AllProps[Name]> }

/** One page to draw: which, its instance key (a new key is a fresh page), and its props. */
export type PageCall = {
	readonly [Name in PageName]: {
		readonly page: Name
		readonly key: string
		readonly props: PageProps[Name]
	}
}[PageName]

export type PageCallOf<Name extends PageName> = Extract<PageCall, { readonly page: Name }>

/** A page by name, with its shared props. */
export const pageCall = <Name extends PageName>(
	page: Name,
	key: string,
	props: PageProps[Name],
): PageCallOf<Name> =>
	// SAFETY: `PageCall` is this object's shape for `Name`; TypeScript does not narrow a mapped union by a generic key.
	({ page, key, props }) as unknown as PageCallOf<Name>

/** How a host draws every page: one entry per name, so a new page fails to compile until each host draws it. */
export type PageTable<Out> = { readonly [Name in PageName]: (call: PageCallOf<Name>) => Out }

/** Draws `call` with its host's entry. */
export const drawPage = <Out>(table: PageTable<Out>, call: PageCall): Out =>
	// SAFETY: `table[call.page]` is the entry for this call's own page, which takes exactly this call.
	(table[call.page] as (call: PageCall) => Out)(call)
