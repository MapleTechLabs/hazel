/**
 * How the phone draws each page the route registry names (`app/screens`): every page is in the
 * phone's bundle, on the services its host provides (`apps/ios/script/phone-host.ts`). The sign-in
 * pages are the gate's (`app/gate`): the shell stands on them while signed out. The browser's own
 * pages (the channel page, the keyboard shortcuts) draw "not on iPhone", which no route reaches.
 */
import type { Hazel } from "@hazel/ui/vocabulary/index"
import { NotFoundPage } from "../app/NotFoundPage"
import { drawPage, type PageCall, type PageTable } from "../app/pages"
import { RedirectPage } from "../app/RedirectPage"
import { UnavailablePage } from "../app/UnavailablePage"
import { ContinuePage } from "../auth/pages/auth/continue/ContinuePage"
import { DesktopPage } from "../auth/pages/auth/desktop/DesktopPage"
import { RegisterPage } from "../auth/pages/auth/register/RegisterPage"
import { SignInPage } from "../auth/pages/sign-in/SignInPage"
import { InvitePage } from "../auth/pages/invite/InvitePage"
import { JoinPage } from "../auth/pages/join/JoinPage"
import { OAuthAuthorizePage } from "../auth/pages/oauth/authorize/OAuthAuthorizePage"
import { BotInstallPage } from "../auth/pages/oauth/bot-install/BotInstallPage"
import { ChannelDetails } from "../channel-settings/ChannelDetails"
import { ConnectPage } from "../channel-settings/pages/connect/ConnectPage"
import { ChannelIntegrationsPage } from "../channel-settings/pages/integrations/IntegrationsPage"
import { OverviewPage as ChannelOverviewPage } from "../channel-settings/pages/overview/OverviewPage"
import { HostedChannelSidebar } from "../channel-sidebar/hosted"
import { HostedChannelScreen } from "../chat/hosted"
import { ChatIndexPage } from "../chat/pages/ChatIndexPage"
import { ChatDmsPage } from "../chat/pages/dms/ChatDmsPage"
import { FilesPage } from "../chat/pages/files/FilesPage"
import { MediaPage } from "../chat/pages/files/media/MediaPage"
import { AttentionPage } from "../customers/pages/attention/AttentionPage"
import { CustomerDetailPage } from "../customers/pages/CustomerDetailPage"
import { InboxPage as CustomersInboxPage } from "../customers/pages/inbox/InboxPage"
import { ListPage as CustomersListPage } from "../customers/pages/list/ListPage"
import { OverviewPage as CustomersOverviewPage } from "../customers/pages/OverviewPage"
import { FeatureFlagsPage } from "../customers/pages/settings/feature-flags/FeatureFlagsPage"
import { PlansPage } from "../customers/pages/settings/plans/PlansPage"
import { SignalRulePage } from "../customers/pages/settings/signals/SignalRulePage"
import { SignalsPage } from "../customers/pages/settings/signals/SignalsPage"
import { SlaPage } from "../customers/pages/settings/sla/SlaPage"
import { SourceDetailPage } from "../customers/pages/settings/sources/SourceDetailPage"
import { SourcesPage } from "../customers/pages/settings/sources/SourcesPage"
import { UnmatchedPage } from "../customers/pages/settings/unmatched/UnmatchedPage"
import { SupportReportPage } from "../customers/pages/support/SupportReportPage"
import { HostedDms } from "../dms/hosted"
import { AgentsPage } from "../my-settings/pages/agents/AgentsPage"
import { AppearancePage } from "../my-settings/pages/appearance/AppearancePage"
import { DesktopSettingsPage } from "../my-settings/pages/desktop/DesktopPage"
import { DesktopUpdate } from "../my-settings/platform"
import { LinkedAccountsPage } from "../my-settings/pages/linked-accounts/LinkedAccountsPage"
import { NotificationsPage as NotificationSettingsPage } from "../my-settings/pages/notifications/NotificationsPage"
import { ProfilePage as MyProfilePage } from "../my-settings/pages/profile/ProfilePage"
import { HostedNotificationsPage } from "../notifications/hosted"
import { OnboardingPage } from "../onboarding/pages/onboarding/OnboardingPage"
import { SetupOrganizationPage } from "../onboarding/pages/setup-organization/SetupOrganizationPage"
import { HostedHomePage } from "../org/hosted"
import { MorePage } from "../org/pages/more/MorePage"
import { RootPage } from "../org/pages/RootPage"
import { ProfilePage } from "../org/pages/profile/ProfilePage"
import { SelectOrganizationPage } from "../org/pages/select-organization/SelectOrganizationPage"
import { ChatSyncConnectionPage } from "../settings/pages/chat-sync/connection/ChatSyncConnectionPage"
import { ChatSyncPage } from "../settings/pages/chat-sync/ChatSyncPage"
import { ConnectInvitesPage } from "../settings/pages/connect-invites/ConnectInvitesPage"
import { CustomEmojisPage } from "../settings/pages/custom-emojis/CustomEmojisPage"
import { DebugPage } from "../settings/pages/debug/DebugPage"
import { GeneralPage } from "../settings/pages/general/GeneralPage"
import { GroupsPage } from "../settings/pages/groups/GroupsPage"
import { IntegrationPage } from "../settings/pages/integrations/detail/IntegrationPage"
import { InstalledAppsPage } from "../settings/pages/integrations/installed/InstalledAppsPage"
import { IntegrationsPage } from "../settings/pages/integrations/IntegrationsPage"
import { MarketplacePage } from "../settings/pages/integrations/marketplace/MarketplacePage"
import { YourAppsPage } from "../settings/pages/integrations/your-apps/YourAppsPage"
import { InvitationsPage } from "../settings/pages/invitations/InvitationsPage"
import { TeamPage } from "../settings/pages/team/TeamPage"

/**
 * The phone's page for `call`, keyed by `href`: the phone keeps each screen alive by its href
 * (`PhoneShell`'s `keepAlive`), so one href is one instance.
 */
export const phonePage = <Msg>(h: Hazel.H<Msg>, href: string, call: PageCall) => {
	/** A page only the browser draws; the registry never gives it to the phone. */
	const browserOnly = () =>
		UnavailablePage(h, {
			key: href,
			props: { title: "Not on iPhone", description: "Open this page in Hazel on the web." },
		})
	const table = {
		Redirect: ({ props }) => RedirectPage(h, { key: href, props }),
		NotFound: ({ props }) => NotFoundPage(h, { key: href, props }),
		Unavailable: ({ props }) => UnavailablePage(h, { key: href, props }),
		Root: ({ props }) => RootPage(h, { key: href, props }),
		SignIn: ({ props }) => SignInPage(h, { key: href, props }),
		Register: ({ props }) => RegisterPage(h, { key: href, props }),
		Continue: ({ props }) => ContinuePage(h, { key: href, props }),
		AuthDesktop: ({ props }) => DesktopPage(h, { key: href, props }),
		Invite: ({ props }) => InvitePage(h, { key: href, props }),
		Join: ({ props }) => JoinPage(h, { key: href, props }),
		OAuthAuthorize: ({ props }) => OAuthAuthorizePage(h, { key: href, props }),
		BotInstall: ({ props }) => BotInstallPage(h, { key: href, props }),
		Onboarding: ({ props }) => OnboardingPage(h, { key: href, props }),
		SetupOrganization: ({ props }) => SetupOrganizationPage(h, { key: href, props }),
		SelectOrganization: ({ props }) => SelectOrganizationPage(h, { key: href, props }),
		ChannelList: ({ props }) => HostedChannelSidebar(h, { key: href, props }),
		ChatIndex: ({ props }) => ChatIndexPage(h, { key: href, props }),
		DmsList: ({ props }) => HostedDms(h, { key: href, props }),
		DmsCards: ({ props }) => ChatDmsPage(h, { key: href, props }),
		ChannelScreen: ({ props }) => HostedChannelScreen(h, { key: href, props }),
		ChannelPage: browserOnly,
		Files: ({ props }) => FilesPage(h, { key: href, props }),
		Media: ({ props }) => MediaPage(h, { key: href, props }),
		Inbox: ({ props }) => HostedNotificationsPage(h, { key: href, props }),
		Home: ({ props }) => HostedHomePage(h, { key: href, props }),
		More: ({ props }) => MorePage(h, { key: href, props }),
		Profile: ({ props }) => ProfilePage(h, { key: href, props }),
		ChannelDetails: ({ props }) => ChannelDetails(h, { key: href, props }),
		ChannelOverview: ({ props }) => ChannelOverviewPage(h, { key: href, props }),
		ChannelIntegrations: ({ props }) => ChannelIntegrationsPage(h, { key: href, props }),
		ChannelConnect: ({ props }) => ConnectPage(h, { key: href, props }),
		SettingsGeneral: ({ props }) => GeneralPage(h, { key: href, props }),
		Team: ({ props }) => TeamPage(h, { key: href, props }),
		Invitations: ({ props }) => InvitationsPage(h, { key: href, props }),
		Debug: ({ props }) => DebugPage(h, { key: href, props }),
		Groups: ({ props }) => GroupsPage(h, { key: href, props }),
		CustomEmojis: ({ props }) => CustomEmojisPage(h, { key: href, props }),
		ConnectInvites: ({ props }) => ConnectInvitesPage(h, { key: href, props }),
		ChatSync: ({ props }) => ChatSyncPage(h, { key: href, props }),
		ChatSyncConnection: ({ props }) => ChatSyncConnectionPage(h, { key: href, props }),
		Integrations: ({ props }) => IntegrationsPage(h, { key: href, props }),
		InstalledApps: ({ props }) => InstalledAppsPage(h, { key: href, props }),
		Marketplace: ({ props }) => MarketplacePage(h, { key: href, props }),
		YourApps: ({ props }) => YourAppsPage(h, { key: href, props }),
		Integration: ({ props }) => IntegrationPage(h, { key: href, props }),
		Appearance: ({ props }) => AppearancePage(h, { key: href, props }),
		NotificationSettings: ({ props }) => NotificationSettingsPage(h, { key: href, props }),
		// The native app neither opens at login nor updates itself: the App Store does.
		DesktopSettings: () =>
			DesktopSettingsPage(h, {
				key: href,
				props: { hasAutostart: false, hasUpdates: false, update: DesktopUpdate.Idle() },
			}),
		Keybinds: browserOnly,
		MyProfile: ({ props }) => MyProfilePage(h, { key: href, props }),
		Agents: ({ props }) => AgentsPage(h, { key: href, props }),
		LinkedAccounts: ({ props }) => LinkedAccountsPage(h, { key: href, props }),
		CustomersOverview: ({ props }) => CustomersOverviewPage(h, { key: href, props }),
		CustomerDetail: ({ props }) => CustomerDetailPage(h, { key: href, props }),
		SupportReport: ({ props }) => SupportReportPage(h, { key: href, props }),
		Attention: ({ props }) => AttentionPage(h, { key: href, props }),
		CustomersList: ({ props }) => CustomersListPage(h, { key: href, props }),
		CustomersInbox: ({ props }) => CustomersInboxPage(h, { key: href, props }),
		Signals: ({ props }) => SignalsPage(h, { key: href, props }),
		SignalRule: ({ props }) => SignalRulePage(h, { key: href, props }),
		Plans: ({ props }) => PlansPage(h, { key: href, props }),
		FeatureFlags: ({ props }) => FeatureFlagsPage(h, { key: href, props }),
		Sources: ({ props }) => SourcesPage(h, { key: href, props }),
		SourceDetail: ({ props }) => SourceDetailPage(h, { key: href, props }),
		Unmatched: ({ props }) => UnmatchedPage(h, { key: href, props }),
		Sla: ({ props }) => SlaPage(h, { key: href, props }),
	} satisfies PageTable<unknown>
	return drawPage<ReturnType<(typeof table)[keyof typeof table]>>(table, call)
}
