/**
 * The web app's root: an Effect UI component that owns the boot, the session and its gate, the
 * organization, the route (today's URLs and redirects), the theme, the keys, the notification
 * sinks, the toasts, presence, desktop updates and the page frame. Every page is an Effect UI
 * component (`native-pages.ts`).
 */
import { Head } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { PageContext } from "@hazel/shared-screens/app/page-context"
import { Schema } from "effect"
import { twJoin } from "tailwind-merge"
import * as AsyncData from "~/lib/async-data"
import { currentServer } from "~/config/server"
import { comboLabel } from "~/lib/keybindings/key-combo"
import { toFailureMessage } from "@hazel/shared-screens/lib/failure-message"
import { badgedTitle } from "../platform/badge"
import { isPublicRoute } from "@hazel/shared-screens/app/gate"
import { orgSlugOf, titleOf } from "../route"
import type { CurrentUser, Organization } from "../session"
import { LINK_PREVIEW_URL } from "../chat/unfurl"
import { assistantContextOf, column, setupHrefOf, toggleButton } from "./assistant"
import { ShellAssistantPanel } from "./children"
import { appError, appLoader, organizationNotFound, pageNotFound } from "./chrome"
import {
	mobileChromeOf,
	navRail,
	type RailInputs,
	sidebarDock,
	sidebarInner,
	sidebarInset,
	sidebarProvider,
	tabBar,
	topBar,
} from "./frame"
import {
	type AppFlags,
	AppModel,
	badgeOfModel,
	currentUserOf,
	init,
	isOverlayOpenOf,
	keysOf,
	memberOf,
	organizationOf,
	update,
} from "./logic"
import { AppMessage } from "./message"
import { modalOf } from "./modals"
import { nativePageOf } from "./native-pages"
import { layoutOf } from "./viewport"
import { channelKeysOf } from "@hazel/shared-screens/chat/pages/channel/host"
import { paletteShortcuts, ShellCommandPalette } from "./palette"
import { paletteDestinations } from "@hazel/shared-screens/app/destinations"
import { hostHas } from "../shell/destinations"
import {
	type ChromeData,
	dockSidebar,
	isPhoneChatList,
	phoneChatList,
	phoneSheet,
	sectionContent,
} from "./sections"
import { dockSidebarOf, sectionLayoutOf } from "../shell/sections"
import { VoiceCall } from "@hazel/shared-screens/voice/VoiceCall"
import { VoicePanel } from "@hazel/shared-screens/voice/VoicePanel"
import { WebIncomingCall } from "../voice/call"
import {
	CALL_CHAT_FRAME,
	PAGE_UNDER_VOICE_STAGE,
	SHELL_UNDER_VOICE_STAGE,
	VOICE_SLOT_EMPTY,
	VOICE_STAGE_SLOT,
	VoiceStage,
} from "../voice/stage"
import { subscriptions as subscriptionsOf } from "./subscriptions"
import { AppRoute } from "./routes"
import { authOf, OrgState, Session } from "./state"
import { AppToasts } from "./toasts"
import * as Notifications from "../shell/notifications"

/** Read before the first render (`entry.ts`), so a stored theme or the viewport never flash. */
export interface Boot extends AppFlags {
	readonly isCreateChannelHintDismissed: boolean
}

const BootSchema = Schema.declare((_: unknown): _ is Boot => true)

const AppDef = Html.component({
	name: "App",
	props: Schema.Struct({ route: AppRoute, boot: BootSchema }),
	model: AppModel,
	message: AppMessage,
})

type H = Parameters<Parameters<typeof AppDef.view>[0]>[0]

// VIEW

const loader = (h: H, isStalled: boolean) => appLoader(h, isStalled ? AppMessage.PressedReload() : undefined)

/** The session a native page reads (`shared-screens/src/app/session.ts`). */
const sessionOf = (model: AppModel) => ({
	auth: authOf(model.session),
	user: currentUserOf(model),
	organization: organizationOf(model),
	member: memberOf(model),
	orgSlug: orgSlugOf(model.route) ?? null,
})

/** The route's page (`native-pages.ts`), inside the owner that collects what it says it shows. */
const page = (h: H, model: AppModel, chrome?: ChromeData) =>
	(chrome !== undefined && isPhoneChatList(model) ? phoneChatList(h, model, chrome) : null) ??
	PageContext(h, {
		onEmit: { Changed: ({ context }) => AppMessage.ChangedPageContext({ context }) },
		view: () => routedPage(h, model) ?? h.div,
	})

const routedPage = (h: H, model: AppModel) =>
	nativePageOf(h, {
		route: model.route,
		session: sessionOf(model),
		layout: layoutOf(model.isMobile),
		nowMs: model.nowMs,
		theme: model.themePreference,
		soundSettings: model.soundSettings,
		desktopUpdate: model.desktopUpdate,
		channelKeys: channelKeysOf(keysOf(model)),
		isOverlayOpen: isOverlayOpenOf(model),
		cdnUrl: currentServer().cdn ?? "https://cdn.hazel.sh",
		linkPreviewUrl: LINK_PREVIEW_URL,
		keybindingOverrides: model.keybindingOverrides,
		keyboardPlatform: model.keyboardPlatform,
		// A failed chunk offers a reload, as a lazy area's pending page does.
		fallback: (failed) => loader(h, failed),
	})

/** The open native modal, over the frame (`modals.ts`). */
const modal = (h: H, model: AppModel) =>
	modalOf(h, model.modal, {
		session: sessionOf(model),
		route: model.route,
		nowMs: model.nowMs,
		keybindingOverrides: model.keybindingOverrides,
		keyboardPlatform: model.keyboardPlatform,
	})

/** The toasts on screen (`toasts.ts`), over everything. */
const toasts = (h: H, model: AppModel) =>
	AppToasts(h, {
		props: { entries: model.toasts.entries },
		onEmit: {
			ElapsedToast: (message) => AppMessage.GotToastsMessage({ message }),
			DismissedToast: (message) => AppMessage.GotToastsMessage({ message }),
			PressedToastAction: (message) => AppMessage.GotToastsMessage({ message }),
		},
	})

const appRoot = (h: H, model: AppModel, ...children: ReadonlyArray<unknown>) =>
	h.div.attr("id", "app").children(...(children as Array<never>), toasts(h, model), modal(h, model))

interface ShellData {
	readonly orgSlug: string
	readonly user: CurrentUser
	readonly organization: Organization
}

const chromeDataOf = (h: H, model: AppModel, data: ShellData): ChromeData => ({
	...data,
	member: memberOf(model),
	isHintDismissedAtBoot: h.props.boot.isCreateChannelHintDismissed,
})

/** The route's page inside its section layout, when the shell draws one (`sections.ts`). */
const sectionPage = (h: H, model: AppModel, data: ShellData) => {
	const layout = sectionLayoutOf(model.route)
	const routed = page(h, model, chromeDataOf(h, model, data))
	return layout === null ? routed : sectionContent(h, model, layout, routed)
}

/**
 * Whether the sidebar's panel holds the call. Without one (a phone, or a wide screen whose sidebar
 * is collapsed or absent) the call's one-row bar is drawn instead: in a phone's column
 * (`phoneShell`), or floating over the page's corner.
 */
const hasSidebarPanel = (model: AppModel) =>
	!model.isMobile && !model.isSidebarCollapsed && dockSidebarOf(model.route) !== null

/** Where the app is, for the call's full view: going anywhere else steps it aside. */
const routeKeyOf = (model: AppModel) => JSON.stringify(model.route)

/**
 * The call in full (`voice/stage.ts`), over the page and beside the sidebar: the main column's
 * whole box on a wide screen, the whole screen on a phone (its tab bar and the call's own bar
 * under it). Hidden while the view draws nothing: minimised, or no call.
 */
const voiceStage = (h: H, model: AppModel) =>
	h.div
		.key("voice-stage")
		.attr("data-slot", VOICE_STAGE_SLOT)
		.class(
			twJoin(
				VOICE_SLOT_EMPTY,
				CALL_CHAT_FRAME,
				"bg-bg",
				model.isMobile
					? "fixed inset-0 z-40 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
					: "absolute inset-x-0 top-0 z-30 h-full max-h-svh",
			),
		)
		.children(
			VoiceStage(h, {
				key: "voice-stage",
				props: {
					routeKey: routeKeyOf(model),
					nowMs: model.nowMs,
					cdnUrl: currentServer().cdn ?? "https://cdn.hazel.sh",
					linkPreviewUrl: LINK_PREVIEW_URL,
				},
			}),
		)

/** The command palette and the call's own surfaces, over the frame. */
const children = (h: H, model: AppModel, data: ShellData) => {
	const { route } = model
	const keys = keysOf(model)
	return [
		model.palette === null
			? null
			: ShellCommandPalette(h, {
					key: `palette:${model.palette.opened}`,
					props: {
						page: model.palette.page,
						open: model.palette.isOpen,
						organizationId: data.organization.id,
						userId: data.user.id,
						orgSlug: data.orgSlug,
						theme: model.themePreference,
						destinations: paletteDestinations(data.orgSlug, hostHas),
						shortcuts: paletteShortcuts(keys["aiPanel.toggle"], model.keyboardPlatform),
						offers: { invite: true, aiPanel: true },
						nowMs: model.nowMs,
					},
					onEmit: {
						RequestedClose: () => AppMessage.RequestedClosePalette(),
						RequestedAiPanel: () => AppMessage.RequestedAiPanelFromPalette(),
						PickedStatus: ({ status }) => AppMessage.PickedPaletteStatus({ status }),
					},
				}),
		// A wide screen with no sidebar on it: the call's bar floats over the page's corner instead.
		model.isMobile || hasSidebarPanel(model)
			? null
			: h.div
					.key("voice-bar")
					.class(
						// Under the call's full view it is out of sight and reach, not gone: the view
						// gives the focus back to the button that opened it.
						`fixed bottom-4 left-20 z-40 w-88 rounded-xl border border-border bg-overlay shadow-lg [#app:has([data-ts=callStage])_&]:invisible ${VOICE_SLOT_EMPTY}`,
					)
					.children(VoicePanel(h, { key: "voice-bar", props: { layout: "bar" } })),
		// Someone calling in a DM (`@hazel/shared-screens/voice/IncomingCall.ts`): over everything, at the top. The desktop
		// app rings in a window of its own, and this stays empty.
		h.div
			.key("incoming-call")
			.attr("role", "alertdialog")
			.attr("aria-label", "Incoming call")
			.class(
				`fixed z-50 rounded-xl border border-border bg-overlay shadow-lg ${
					model.isMobile
						? "inset-x-3 top-[calc(env(safe-area-inset-top)+0.5rem)]"
						: "top-4 right-4 w-88"
				} ${VOICE_SLOT_EMPTY}`,
			)
			.children(
				WebIncomingCall(h, {
					key: "incoming-call",
					props: {
						organizationId: data.organization.id,
						userId: data.user.id,
						orgSlug: data.orgSlug,
						soundEnabled: model.soundSettings.enabled,
						soundVolume: model.soundSettings.volume,
						ringsElsewhere: false,
					},
				}),
			),
	]
}

/** The AI panel in its column (`assistant.ts`), drawn closed too so it keeps its chat. */
const assistant = (h: H, model: AppModel, data: ShellData) =>
	column(
		h,
		{
			isOpen: model.assistant.isOpen,
			isMobile: model.isMobile,
			width: model.assistant.width,
			isSidebarCollapsed: model.isSidebarCollapsed,
		},
		(event) =>
			event._tag === "Resized"
				? AppMessage.ResizedAssistantPanel({ width: event.width })
				: AppMessage.RequestedCloseAssistantPanel(),
		ShellAssistantPanel(h, {
			key: data.organization.id,
			props: {
				organizationId: data.organization.id,
				userId: data.user.id,
				open: model.assistant.isOpen,
				mobile: model.isMobile,
				context: assistantContextOf(model.route, model.pageContext),
				setupHref: setupHrefOf(data.orgSlug),
			},
			onEmit: { RequestedClose: () => AppMessage.RequestedCloseAssistantPanel() },
		}),
	)

/** The rail's toggle, titled with its key as the user's keyboard labels it ("⌘J"). */
const assistantToggle = (h: H, model: AppModel) => {
	const key = keysOf(model)["aiPanel.toggle"]
	return toggleButton(
		h,
		model.assistant.isOpen,
		key === null ? null : comboLabel(key, model.keyboardPlatform),
		AppMessage.PressedAiPanelToggle(),
	)
}

/** Whose screen this is, for the last screen's paint (`app/paint.ts`). */
const paintAttrs = (data: ShellData) => ({ "data-paint": "shell", "data-paint-user": data.user.id })

const railInputsOf = (model: AppModel, data: ShellData): RailInputs => ({
	orgSlug: data.orgSlug,
	route: model.route,
	unreadCount: model.notifications.unreadMentionIds.length,
	appVersion: __APP_VERSION__,
})

/** `$orgSlug/layout.tsx` + `AppSidebar` + `SidebarInset` (`shell/app-shell.ts`). */
const orgShell = (h: H, model: AppModel, data: ShellData) =>
	// The voice call around the shell (`@hazel/shared-screens/voice/VoiceCall.ts`). It draws nothing itself; kept at the
	// shell's root it outlives every route, and its panel, bar and call view read it from below.
	VoiceCall(h, {
		key: "voice",
		props: {
			orgSlug: data.orgSlug,
			soundEnabled: model.soundSettings.enabled,
			soundVolume: model.soundSettings.volume,
			routeKey: routeKeyOf(model),
		},
		view: () => {
			const rail = railInputsOf(model, data)
			return model.isMobile ? phoneShell(h, model, data, rail) : wideShell(h, model, data, rail)
		},
	})

const wideShell = (h: H, model: AppModel, data: ShellData, rail: RailInputs) =>
	h.div
		.attr("id", "app")
		.attrs(paintAttrs(data))
		.children(
			// The panel's edge marks the frame while it is dragged (`assistant.ts`).
			sidebarProvider(h, "[&.cursor-col-resize_iframe]:pointer-events-none").children(
				sidebarDock(
					h,
					model.isSidebarCollapsed,
					"overflow-hidden *:data-[sidebar=default]:flex-row",
					sidebarInner(h).children(
						navRail(h, rail, assistantToggle(h, model)),
						dockSidebar(h, model, chromeDataOf(h, model, data)),
					),
				),
				sidebarInset(h, PAGE_UNDER_VOICE_STAGE).children(
					sectionPage(h, model, data),
					voiceStage(h, model),
				),
				assistant(h, model, data),
			),
			toasts(h, model),
			modal(h, model),
			...children(h, model, data),
		)

/**
 * A phone's shell: one screen-high column with an optional top bar, the page (which scrolls inside
 * itself) and the tab bar, edge to edge, kept out of the status bar and the home indicator.
 */
const phoneShell = (h: H, model: AppModel, data: ShellData, rail: RailInputs) => {
	const chrome = mobileChromeOf(model.route)
	return h.div
		.attr("id", "app")
		.attrs(paintAttrs(data))
		.class(SHELL_UNDER_VOICE_STAGE)
		.children(
			sidebarProvider(
				h,
				"h-dvh flex-col overflow-hidden pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]",
			).children(
				sidebarInset(
					h,
					chrome.hasTabBar ? "min-h-0" : "min-h-0 pb-[env(safe-area-inset-bottom)]",
				).children(
					// The call, wherever the phone is: one row over the page, under the status bar.
					h.div
						.key("voice-bar")
						.class(`shrink-0 px-3 pt-2 ${VOICE_SLOT_EMPTY}`)
						.children(VoicePanel(h, { key: "voice-bar", props: { layout: "bar" } })),
					chrome.topBar === null ? null : topBar(h, chrome.topBar, AppMessage.PressedMobileMenu()),
					// Pages that fill the screen (`h-full`) scroll inside themselves; the rest scroll here.
					h.div
						.class("relative min-h-0 flex-1 overflow-y-auto overscroll-contain")
						.children(sectionPage(h, model, data)),
					chrome.hasTabBar ? tabBar(h, rail, AppMessage.PressedMobileSearch()) : null,
				),
			),
			assistant(h, model, data),
			voiceStage(h, model),
			toasts(h, model),
			phoneSheet(h, model, chromeDataOf(h, model, data)),
			modal(h, model),
			...children(h, model, data),
		)
}

/** `$orgSlug/layout.tsx`: a loader while `useOrganization()` loads the route's organization. */
const orgBody = (h: H, model: AppModel, user: CurrentUser) => {
	const orgSlug = orgSlugOf(model.route)
	if (orgSlug === undefined) return appRoot(h, model, page(h, model))
	return OrgState.match(model.org, {
		None: () => appRoot(h, model, loader(h, false)),
		Loading: ({ isStalled }) => appRoot(h, model, loader(h, isStalled)),
		NotFound: () => appRoot(h, model, organizationNotFound(h, orgSlug)),
		Loaded: ({ organization }) => orgShell(h, model, { orgSlug, user, organization }),
	})
}

const errorScreen = (h: H, title: string, description: string | undefined, onRetry: AppMessage) =>
	appError(h, { title, description, onRetry })

const body = (h: H, model: AppModel) => {
	const { route } = model
	if (route._tag === "NotFound") return appRoot(h, model, pageNotFound(h, route.path))
	if (isPublicRoute(route)) return appRoot(h, model, page(h, model))
	// `_app/layout.tsx`: a loader until the API answers for the session; signed out redirects to sign-in.
	return Session.match(model.session, {
		Loading: () => appRoot(h, model, loader(h, false)),
		SignedOut: () => appRoot(h, model, loader(h, false)),
		Unreachable: ({ reason }) =>
			appRoot(
				h,
				model,
				errorScreen(
					h,
					"Can't reach Hazel",
					toFailureMessage(reason).description,
					AppMessage.PressedRetrySession(),
				),
			),
		// `AppShell`: a loader until `user.me` answers, then the error if it could not.
		SignedIn: ({ user }) =>
			AsyncData.matchData(user, {
				onEmpty: () => appRoot(h, model, loader(h, false)),
				onFailure: (reason) =>
					appRoot(
						h,
						model,
						errorScreen(
							h,
							"Couldn't load your account",
							toFailureMessage(reason).description,
							AppMessage.PressedRetryCurrentUser(),
						),
					),
				onData: (data) => orgBody(h, model, data),
			}),
	})
}

/** The route's title with Discord's unread prefix: `(3) Chat · Hazel`, or `• Chat · Hazel`. */
export const documentTitleOf = (model: AppModel): string =>
	badgedTitle(titleOf(model.route), badgeOfModel(model))

export const App = AppDef.make({
	init: ($) => {
		const next = init($.props.route, $.props.boot)
		return $.set(next.model).run(...next.commands)
	},
	update: ($, message) => {
		const next = update($.model, message)
		return next.model === $.model && next.commands.length === 0
			? $.model
			: $.set(next.model).run(...next.commands)
	},
	subscriptions: subscriptionsOf,
	head: ({ model }) => [Head.title(documentTitleOf(model))],
	view: (h, model) => h.div.class("contents").attr("data-hazel-root", "").children(body(h, model)),
})
