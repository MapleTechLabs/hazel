import { suggestedBillingIntegration } from "@hazel/customer-integrations"
import type { IconName } from "@hazel/ui/vocabulary/options"
import { Option } from "effect"
import type { PaletteDestination } from "../palette/model"
import { AppRoute, hrefOf } from "./route"

/**
 * Every page you can go to inside an organization, once: its label, icon and route. The nav rail,
 * the sidebars and the command palette all read from here, so a page gets the same name and glyph
 * wherever it shows up, and a new page reaches ⌘K by being added here.
 */

export interface Destination {
	readonly label: string
	/** The name in its own sidebar, under that area's header, where the label would repeat it. */
	readonly sidebarLabel?: string
	readonly icon: IconName
	readonly to: (orgSlug: string) => AppRoute
	/** Extra words the palette matches besides the label and its group. */
	readonly keywords?: string
	/** What a host must have for the page to be of use; without it the page is hidden everywhere. */
	readonly needs?: "keyboard" | "desktopApp"
}

const define = <const Id extends string>(destinations: Record<Id, Destination>) => destinations

const DESTINATIONS = define({
	// Areas (the nav rail)
	home: {
		label: "Home",
		icon: "dashboard",
		to: (orgSlug) => AppRoute.OrgHome({ orgSlug }),
		keywords: "dashboard",
	},
	chat: {
		label: "Chat",
		icon: "messages",
		to: (orgSlug) => AppRoute.ChatIndex({ orgSlug }),
		keywords: "messages channels",
	},
	customers: {
		label: "Customers",
		icon: "office",
		to: (orgSlug) => AppRoute.CustomersOverview({ orgSlug }),
		keywords: "accounts crm",
	},
	notifications: {
		label: "Notifications",
		sidebarLabel: "Mentions",
		icon: "bell",
		to: (orgSlug) => AppRoute.NotificationsMentions({ orgSlug }),
		keywords: "activity inbox mentions replies",
	},
	settings: { label: "Settings", icon: "gear", to: (orgSlug) => AppRoute.SettingsGeneral({ orgSlug }) },

	// Notifications
	notificationsUnreads: {
		label: "Unread channels",
		sidebarLabel: "Unreads",
		icon: "chat",
		to: (orgSlug) => AppRoute.NotificationsUnreads({ orgSlug }),
		keywords: "inbox unread new messages",
	},
	notificationsAll: {
		label: "All notifications",
		sidebarLabel: "All activity",
		icon: "envelope",
		to: (orgSlug) => AppRoute.NotificationsAll({ orgSlug }),
		keywords: "inbox activity",
	},

	// Customers
	customersOverview: {
		label: "Overview",
		icon: "presentation",
		to: (orgSlug) => AppRoute.CustomersOverview({ orgSlug }),
		keywords: "dashboard metrics",
	},
	customersAttention: {
		label: "Needs attention",
		icon: "warning",
		to: (orgSlug) => AppRoute.CustomersAttention({ orgSlug }),
		keywords: "signals risk alerts",
	},
	customersInbox: {
		label: "Support inbox",
		icon: "support",
		to: (orgSlug) => AppRoute.CustomersInbox({ orgSlug }),
		keywords: "issues tickets waiting reply",
	},
	customersSupportReport: {
		label: "Support report",
		icon: "chart",
		to: (orgSlug) => AppRoute.CustomersSupportReport({ orgSlug }),
		keywords: "response times stats",
	},
	customersList: {
		label: "Customer list",
		sidebarLabel: "Customers",
		icon: "office",
		to: (orgSlug) => AppRoute.CustomersList({ orgSlug, view: Option.none() }),
		keywords: "list accounts all",
	},
	customersSignals: {
		label: "Signals",
		icon: "lightbulb",
		to: (orgSlug) => AppRoute.CustomersSettingsSignals({ orgSlug }),
		keywords: "rules",
	},
	customersSla: {
		label: "Support SLAs",
		icon: "clock",
		to: (orgSlug) => AppRoute.CustomersSettingsSla({ orgSlug }),
		keywords: "response targets",
	},
	customersPlans: {
		label: "Plans",
		icon: "cube",
		to: (orgSlug) => AppRoute.CustomersSettingsPlans({ orgSlug }),
		keywords: "pricing tiers",
	},
	customersFeatureFlags: {
		label: "Feature flags",
		icon: "rocket",
		to: (orgSlug) => AppRoute.CustomersSettingsFeatureFlags({ orgSlug }),
	},
	customersSources: {
		label: "Data sources",
		icon: "servers",
		to: (orgSlug) => AppRoute.CustomersSettingsSources({ orgSlug }),
		keywords: `${suggestedBillingIntegration.id} providers sync`,
	},

	// Workspace settings
	settingsGeneral: {
		label: "General",
		icon: "gear",
		to: (orgSlug) => AppRoute.SettingsGeneral({ orgSlug }),
	},
	settingsTeam: {
		label: "Team",
		icon: "users",
		to: (orgSlug) => AppRoute.TeamSettings({ orgSlug }),
		keywords: "members people",
	},
	settingsGroups: {
		label: "Groups",
		icon: "profiles",
		to: (orgSlug) => AppRoute.SettingsGroups({ orgSlug }),
		keywords: "user groups roles mentions",
	},
	settingsInvitations: {
		label: "Invitations",
		icon: "user-plus",
		to: (orgSlug) => AppRoute.SettingsInvitations({ orgSlug }),
		keywords: "invite",
	},
	settingsCustomEmojis: {
		label: "Custom emoji",
		icon: "emoji-add",
		to: (orgSlug) => AppRoute.SettingsCustomEmojis({ orgSlug }),
		keywords: "emojis",
	},
	settingsIntegrations: {
		label: "Integrations",
		icon: "integration",
		to: (orgSlug) => AppRoute.SettingsIntegrations({ orgSlug }),
	},
	settingsMarketplace: {
		label: "Marketplace",
		icon: "shop",
		to: (orgSlug) => AppRoute.SettingsIntegrationsMarketplace({ orgSlug }),
		keywords: "apps bots",
	},
	settingsInstalledApps: {
		label: "Installed apps",
		icon: "apps",
		to: (orgSlug) => AppRoute.SettingsIntegrationsInstalled({ orgSlug }),
		keywords: "bots",
	},
	settingsYourApps: {
		label: "Your apps",
		icon: "code",
		to: (orgSlug) => AppRoute.SettingsIntegrationsYourApps({ orgSlug }),
		keywords: "bots developer api",
	},
	settingsConnectInvites: {
		label: "Connect invites",
		icon: "refresh",
		to: (orgSlug) => AppRoute.SettingsConnectInvites({ orgSlug }),
		keywords: "hazel connect shared channels",
	},
	settingsChatSync: {
		label: "Chat sync",
		icon: "refresh",
		to: (orgSlug) => AppRoute.SettingsChatSync({ orgSlug }),
		keywords: "slack discord connections bridge",
	},
	settingsDebug: {
		label: "Debug",
		icon: "servers",
		to: (orgSlug) => AppRoute.SettingsDebug({ orgSlug }),
	},

	// Account settings
	myAppearance: {
		label: "Appearance",
		icon: "paintbrush",
		to: (orgSlug) => AppRoute.MySettingsAppearance({ orgSlug }),
		keywords: "theme dark light accent",
	},
	myProfile: {
		label: "Profile",
		icon: "user",
		to: (orgSlug) => AppRoute.MySettingsProfile({ orgSlug }),
		keywords: "my account name avatar me",
	},
	myLinkedAccounts: {
		label: "Linked accounts",
		icon: "refresh",
		to: (orgSlug) =>
			AppRoute.MySettingsLinkedAccounts({
				orgSlug,
				connectionStatus: Option.none(),
				provider: Option.none(),
				errorCode: Option.none(),
			}),
		keywords: "github google slack discord",
	},
	myAgents: {
		label: "Agents",
		icon: "sparkles",
		to: (orgSlug) => AppRoute.MySettingsAgents({ orgSlug }),
		keywords: "ai mcp claude",
	},
	myNotifications: {
		label: "Notification settings",
		sidebarLabel: "Notifications",
		icon: "bell",
		to: (orgSlug) => AppRoute.MySettingsNotifications({ orgSlug }),
		keywords: "sound email push",
	},
	myKeybinds: {
		label: "Keybinds",
		icon: "keyboard",
		to: (orgSlug) => AppRoute.MySettingsKeybinds({ orgSlug }),
		keywords: "keyboard shortcuts hotkeys",
		needs: "keyboard",
	},
	myDesktop: {
		label: "Desktop",
		icon: "cube",
		to: (orgSlug) => AppRoute.MySettingsDesktop({ orgSlug }),
		keywords: "app updates",
		needs: "desktopApp",
	},
})

export type DestinationId = keyof typeof DESTINATIONS

export const destination = (id: DestinationId): Destination => DESTINATIONS[id]

/** The palette's groups, in order: each names its pages, the first one shows before you type. */
const DESTINATION_GROUPS: ReadonlyArray<{
	readonly title: string
	readonly ids: ReadonlyArray<DestinationId>
	/** Shown on the palette's home page before anything is typed (else only as a search result). */
	readonly isPinned?: boolean
}> = [
	{ title: "Navigation", ids: ["home", "chat", "customers", "notifications", "settings"], isPinned: true },
	{
		title: "Customer pages",
		ids: [
			"customersOverview",
			"customersAttention",
			"customersInbox",
			"customersSupportReport",
			"customersList",
			"customersSignals",
			"customersSla",
			"customersPlans",
			"customersFeatureFlags",
			"customersSources",
		],
	},
	{
		title: "Workspace settings",
		ids: [
			"settingsGeneral",
			"settingsTeam",
			"settingsGroups",
			"settingsInvitations",
			"settingsIntegrations",
			"settingsMarketplace",
			"settingsInstalledApps",
			"settingsYourApps",
			"settingsCustomEmojis",
			"settingsChatSync",
			"settingsConnectInvites",
			"settingsDebug",
		],
	},
	{
		title: "Account settings",
		ids: [
			"myProfile",
			"myAppearance",
			"myNotifications",
			"myKeybinds",
			"myLinkedAccounts",
			"myAgents",
			"myDesktop",
		],
	},
	{ title: "Notifications", ids: ["notificationsUnreads", "notificationsAll"] },
]

/** The page's href in `orgSlug`. */
export const destinationHref = (id: DestinationId, orgSlug: string): string =>
	hrefOf(DESTINATIONS[id].to(orgSlug))

/** What this host has of what pages need. */
export type HostHas = Readonly<Record<NonNullable<Destination["needs"]>, boolean>>

/** Whether the page is of use on a host with `has`. */
export const isDestinationOn = (id: DestinationId, has: HostHas): boolean => {
	const { needs } = destination(id)
	return needs === undefined || has[needs]
}

/** The pages in `orgSlug` a host with `has` can show, by palette group; the pinned group shows before typing. */
export const paletteDestinations = (orgSlug: string, has: HostHas): ReadonlyArray<PaletteDestination> =>
	DESTINATION_GROUPS.flatMap((group) =>
		group.ids
			.filter((id) => isDestinationOn(id, has))
			.map((id) => {
				const page = destination(id)
				return {
					id,
					label: page.label,
					group: group.title,
					keywords: [page.sidebarLabel ?? "", page.keywords ?? ""].join(" ").trim(),
					icon: page.icon,
					href: destinationHref(id, orgSlug),
					pinned: group.isPinned === true,
				}
			}),
	)
