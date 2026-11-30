/** The More tab's links, by route: one module on its own, so a host reads them without the page. */
import { Option } from "effect"
import { AppRoute, hrefOf } from "../../../app/route"

/**
 * The More tab's rows for `orgSlug`, as every host links them: on a phone it is the way to every
 * settings page (a desk reaches them from the settings sidebar). Keyboard shortcuts and the desktop
 * app's settings are left out: a phone has neither.
 */
export const moreHrefsOf = (orgSlug: string) => ({
	profile: hrefOf(AppRoute.MySettingsProfile({ orgSlug })),
	customers: hrefOf(AppRoute.CustomersOverview({ orgSlug })),
	members: hrefOf(AppRoute.OrgHome({ orgSlug })),
	invite: hrefOf(AppRoute.SettingsInvitations({ orgSlug })),
	workspaceSettings: hrefOf(AppRoute.SettingsGeneral({ orgSlug })),
	team: hrefOf(AppRoute.TeamSettings({ orgSlug })),
	groups: hrefOf(AppRoute.SettingsGroups({ orgSlug })),
	customEmojis: hrefOf(AppRoute.SettingsCustomEmojis({ orgSlug })),
	integrations: hrefOf(AppRoute.SettingsIntegrations({ orgSlug })),
	installedApps: hrefOf(AppRoute.SettingsIntegrationsInstalled({ orgSlug })),
	marketplace: hrefOf(AppRoute.SettingsIntegrationsMarketplace({ orgSlug })),
	yourApps: hrefOf(AppRoute.SettingsIntegrationsYourApps({ orgSlug })),
	chatSync: hrefOf(AppRoute.SettingsChatSync({ orgSlug })),
	connectInvites: hrefOf(AppRoute.SettingsConnectInvites({ orgSlug })),
	notifications: hrefOf(AppRoute.MySettingsNotifications({ orgSlug })),
	appearance: hrefOf(AppRoute.MySettingsAppearance({ orgSlug })),
	linkedAccounts: hrefOf(
		AppRoute.MySettingsLinkedAccounts({
			orgSlug,
			connectionStatus: Option.none(),
			provider: Option.none(),
			errorCode: Option.none(),
		}),
	),
	agents: hrefOf(AppRoute.MySettingsAgents({ orgSlug })),
	switchWorkspace: hrefOf(AppRoute.SelectOrganization()),
})
