import { frameOf } from "@hazel/shared-screens/app/screens"
import {
	AppRoute,
	channelSettingsTabOf,
	hrefOf,
	isChannelChatRoute,
	type OrgSection,
	orgSectionOf,
	orgSlugOf,
} from "../route"

/** Which chrome a route gets on a phone: the tab bar, and a top bar for pages with no header. */

/** What a phone shows around the page: the tab bar, and a top bar for pages that have no header. */
export type MobileChrome = Readonly<{
	/** The tab bar; not inside a conversation, which fills the screen down to its composer. */
	hasTabBar: boolean
	/** A top bar over the page: back to the chat list, the section's menu, or none. */
	topBar: MobileTopBar | null
}>

export type MobileTopBar =
	| Readonly<{ _tag: "Back"; title: string; href: string }>
	| Readonly<{ _tag: "Section"; title: string }>

const SECTION_TITLES = {
	Settings: "Settings",
	MySettings: "Settings",
	Notifications: "Activity",
	Customers: "Customers",
} as const satisfies Record<Exclude<OrgSection, "Chat">, string>

/** The bar's title: the section, or for Activity the inbox shown (its page has no heading on a phone). */
const sectionTitleOf = (route: AppRoute, section: Exclude<OrgSection, "Chat">): string =>
	AppRoute.matchOrElse(
		route,
		{
			NotificationsMentions: () => "Mentions",
			NotificationsUnreads: () => "Unreads",
			NotificationsAll: () => "All activity",
		},
		() => SECTION_TITLES[section],
	)

/**
 * The bar title of a settings page the registry does not frame: on the phone (iOS) these draw their
 * own "Unavailable" screen, which must not be framed again, but the web phone draws the page itself.
 */
const unframedTitleOf = (route: AppRoute): string | null =>
	AppRoute.matchOrElse(
		route,
		{ MySettingsDesktop: () => "Desktop app", MySettingsKeybinds: () => "Keyboard shortcuts" },
		() => null,
	)

/**
 * The chrome a route gets on a phone. The chat list draws its own header (the org switcher); a
 * conversation and a channel's settings draw a header that leads back; Members is a page the chat
 * list opens; the other sections have a secondary sidebar, which their top bar's menu opens.
 */
export const mobileChromeOf = (route: AppRoute): MobileChrome => {
	const orgSlug = orgSlugOf(route)
	const section = orgSectionOf(route)
	if (orgSlug === undefined || section === undefined) return { hasTabBar: false, topBar: null }
	if (isChannelChatRoute(route) || channelSettingsTabOf(route) !== undefined)
		return { hasTabBar: false, topBar: null }
	if (route._tag === "OrgHome")
		return {
			hasTabBar: true,
			topBar: { _tag: "Back", title: "Members", href: hrefOf(AppRoute.ChatIndex({ orgSlug })) },
		}
	// A member's profile has no bar of its own: it leads back to Members, the list that opens it.
	if (route._tag === "Profile")
		return {
			hasTabBar: true,
			topBar: { _tag: "Back", title: "Profile", href: hrefOf(AppRoute.OrgHome({ orgSlug })) },
		}
	if (section === "Chat") return { hasTabBar: true, topBar: null }
	// Settings pages are opened from the More tab, which lists them all (a phone has no settings
	// sidebar to switch between them), so each leads back to it under its own title, as on iOS.
	if (section === "Settings" || section === "MySettings")
		return {
			hasTabBar: true,
			topBar: {
				_tag: "Back",
				title: frameOf(route) ?? unframedTitleOf(route) ?? SECTION_TITLES[section],
				href: hrefOf(AppRoute.OrgMore({ orgSlug })),
			},
		}
	return { hasTabBar: true, topBar: { _tag: "Section", title: sectionTitleOf(route, section) } }
}
