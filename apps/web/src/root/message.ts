// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { UiSchema } from "@effect/ui"
import { AppRequest } from "@hazel/shared-screens/app/requests"
import { PresenceStatus } from "@hazel/shared-screens/palette/CommandPalette"
import { Assistant } from "@hazel/domain/models"
import { ChannelId, NotificationId, OrganizationId, UserId } from "@hazel/schema"
import { Schema } from "effect"
import { CommonReason } from "~/lib/error-messages"
import { SessionAnswer } from "../app/auth"
import { LayoutHotkeyActionId } from "../overlay/hotkeys"
import { DesktopMenuItem } from "../platform/desktop-menu"
import * as PresenceMessage from "../platform/presence/message"
import * as Updates from "../platform/updates"
import * as ChannelData from "../shell/channels-sidebar/model"
import * as Notifications from "../shell/notifications"
import * as Toasts from "./toasts"
import { CurrentUser, Member, Organization } from "../session"
import { ResolvedTheme } from "../theme"
import { AppRoute } from "./routes"

/** Why `channel.createDm` failed. `AlreadyExists`: the server has a DM the synced rows don't show yet. */
export const CreateDmFailure = Schema.Union([Schema.Literals(["AlreadyExists"]), CommonReason])
export type CreateDmFailure = typeof CreateDmFailure.Type

/** An organization in the switcher (`SwitchServerMenu`): the next and previous organization keys. */
export const SwitcherOrg = Schema.Struct({
	id: OrganizationId,
	name: Schema.String,
	slug: Schema.NullOr(Schema.String),
	logoUrl: Schema.NullOr(Schema.String),
})
export type SwitcherOrg = typeof SwitcherOrg.Type

/** The shell's messages: the session, the organization, the route, the theme, the keys and the toasts. */
export const AppMessage = UiSchema.TaggedEnum({
	ChangedRoute: { route: AppRoute },
	ChangedSystemTheme: { theme: ResolvedTheme },
	/** `useSidebar().isMobile`: the `(max-width: 47.999rem)` media query changed. */
	ChangedViewport: { isMobile: Schema.Boolean },
	FailedSaveThemePreference: {},
	FailedSaveSoundSettings: {},
	FailedSaveKeybindings: {},
	/** The member's latest notifications (newest first), for the sound and native sinks. */
	UpdatedRecentNotifications: { ids: Schema.Array(NotificationId) },
	/** The user's unread notifications in every organization. */
	UpdatedUnreadMentions: { ids: Schema.Array(NotificationId) },
	ChangedAuth: { auth: SessionAnswer },
	/** The API did not answer the session check: nothing is known about the session. */
	FailedCheckSession: { reason: CommonReason },
	PressedRetrySession: {},
	/** The API refused to exchange the session for an access token. */
	RejectedSession: {},
	SucceededFetchCurrentUser: { user: CurrentUser },
	FailedFetchCurrentUser: { reason: CommonReason },
	PressedRetryCurrentUser: {},
	SucceededSignOut: {},
	FailedSignOut: { reason: CommonReason },
	/** The organization query for `orgSlug` answered (found or not). */
	UpdatedOrganization: { orgSlug: Schema.String, organization: Schema.NullOr(Organization) },
	/** The organization query for `orgSlug` has not loaded after a while, or its source failed. */
	StalledOrganization: { orgSlug: Schema.String },
	PressedReload: {},
	/** The user's row in `organizationId` (null when they have none). */
	UpdatedMember: { organizationId: OrganizationId, member: Schema.NullOr(Member) },
	TickedClock: { nowMs: Schema.Finite },
	/** A desktop app menu item (`menu-*` events from the Tauri host). */
	PressedDesktopMenuItem: { item: DesktopMenuItem },
	/** A `$orgSlug/layout.tsx` binding fired. */
	PressedHotkey: { actionId: LayoutHotkeyActionId },
	/** A native page asked the app for something (`native-pages.ts`). */
	ReceivedAppRequest: { request: AppRequest },
	/** The open native modal asked to close (`modals.ts`); a stale opening's ask is ignored. */
	RequestedCloseModal: { instance: Schema.Int },
	/** The tab bar's search, a section's top bar menu and the nav rail's AI button. */
	PressedMobileSearch: {},
	PressedMobileMenu: {},
	PressedAiPanelToggle: {},
	/** A phone's sidebar sheet was dismissed. */
	DismissedSectionSheet: {},
	/** The channel list of `org:user` loaded (`ChannelSidebar`'s `Loaded`). */
	LoadedChannelList: { key: Schema.String },
	/** The AI panel's edge was released or moved by a key (`root/assistant.ts`). */
	ResizedAssistantPanel: { width: Schema.Finite },
	/** The AI panel's close button, or Escape inside it. */
	RequestedCloseAssistantPanel: {},
	/** The command palette's events (`palette.ts`). */
	RequestedClosePalette: {},
	RequestedAiPanelFromPalette: {},
	PickedPaletteStatus: { status: PresenceStatus },
	/** A toast's close button, its timer, or its action button (`toasts.ts`). */
	GotToastsMessage: { message: Toasts.Message },
	/** The organization's channel data (`shell/channels-sidebar`). */
	GotChannelDataMessage: { message: ChannelData.Message },
	UpdatedUserOrganizations: { organizations: Schema.Array(SwitcherOrg) },
	/** The member's unread notifications and the "Mark all as read" calls (`shell/notifications.ts`). */
	GotNotificationsMessage: { message: Notifications.Message },
	/** Activity's "Mark all as read". */
	PressedMarkAllRead: {},
	GotPresenceMessage: { message: PresenceMessage.Message },
	GotUpdatesMessage: { message: Updates.Message },
	SucceededCreateDm: {
		organizationId: OrganizationId,
		orgSlug: Schema.String,
		userId: UserId,
		channelId: ChannelId,
		name: Schema.String,
	},
	FailedCreateDm: { organizationId: OrganizationId, userId: UserId, reason: CreateDmFailure },
	/** What the routed page says the member is looking at (`PageContext`). */
	ChangedPageContext: { context: Schema.NullOr(Assistant.Context) },
})
export type AppMessage = typeof AppMessage.Type
