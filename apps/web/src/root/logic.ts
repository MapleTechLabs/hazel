/**
 * The shell's decisions as pure functions of its Model: the session, the organization, the route's
 * redirects, the theme, the keys, the toasts, the shell's data (channel order, notifications,
 * presence, desktop updates) and the pages' requests. `app.ts` runs them.
 */
import { Command, Component, Router } from "@effect/ui"
import { AppRequest, PalettePage } from "@hazel/shared-screens/app/requests"
import { isAppHref } from "@hazel/shared-screens/app/navigator"
import { Assistant } from "@hazel/domain/models"
import { canPerform, RPC_SCOPE_MAP } from "@hazel/domain/scopes"
import { type ChannelId, NotificationId, OrganizationId, UserId } from "@hazel/schema"
import { Effect, Match, Option, Schema } from "effect"
import * as AsyncData from "~/lib/async-data"
import {
	type CommonReason,
	isRetryableReason,
	toFailureMessage,
} from "@hazel/shared-screens/lib/failure-message"
import { Platform as KeyboardPlatform } from "~/lib/keybindings/key-combo"
import { Overrides } from "~/lib/keybindings/keymap"
import { appKeymap } from "~/lib/keybindings/app-keymap"
import { errorToast, errorToastOf, loadingToast, successToast } from "../data/actions"
import { ModalRequest } from "../overlay/modal/requests"
import type { LayoutHotkeyActionId } from "../overlay/hotkeys"
import type { ToastAction, ToastRequest } from "../overlay/toasts"
import { Badge, badgeOf, NO_BADGE } from "../platform/badge"
import type { DesktopMenuItem } from "../platform/desktop-menu"
import * as PresenceMessage from "../platform/presence/message"
import * as PresenceModel from "../platform/presence/model"
import * as PresenceUpdate from "../platform/presence/update"
import * as Updates from "../platform/updates"
import { authRedirect, isPublicRoute, routeRedirect } from "@hazel/shared-screens/app/gate"
import { AppRoute, chatChannelIdOf, hrefOf, organizationRoute, orgSlugOf } from "../route"
import { CurrentUser, type Member, type Organization } from "../session"
import { SoundSettings } from "../notification-sound"
import * as ChannelData from "../shell/channels-sidebar"
import * as ChannelNavigation from "../shell/channels-sidebar/navigation"
import * as Notifications from "../shell/notifications"
import { ResolvedTheme, resolveTheme, type ThemeCustomization, ThemePreference } from "../theme"
import {
	initialStored,
	SaveAssistantPanel,
	FocusAssistantToggle,
	Stored as AssistantStored,
} from "./assistant"
import * as Commands from "./commands"
import { AppMessage, type CreateDmFailure, SwitcherOrg } from "./message"
import { isNativeModal, OpenModal } from "./modals"
import { AppRoutes, routeOfHref } from "./routes"
import {
	authOf,
	currentUserOfSession,
	loadedOrgOf,
	MemberData,
	memberOfOrg,
	OrgState,
	orgStateFor,
	Session,
} from "./state"
import * as Toasts from "./toasts"
import { layoutOf } from "./viewport"

// MODEL

export const AppModel = Schema.Struct({
	route: AppRoute,
	/** `pathname + search`, for `redirect_url`. */
	currentUrl: Schema.String,
	session: Session,
	org: OrgState,
	/** `useSidebar().isMobile`: the `(max-width: 47.999rem)` viewport. */
	isMobile: Schema.Boolean,
	/** Wall clock for presence and status expiry, ticking while the signed-in shell shows. */
	nowMs: Schema.Finite,
	themePreference: ThemePreference,
	systemTheme: ResolvedTheme,
	soundSettings: SoundSettings,
	keybindingOverrides: Overrides,
	keyboardPlatform: KeyboardPlatform,
	/** When this app load started, for the notification sinks. */
	sessionStartMs: Schema.Finite,
	/** The user's unread notifications in every organization: the badges' mention count. */
	unreadMentionIds: Schema.Array(NotificationId),
	/** The toasts on screen (`toasts.ts`). */
	toasts: Toasts.Model,
	/** The organization's channel data beside the list: the badge's unread channels, the Alt+Arrow order. */
	channelData: ChannelData.Model,
	/** The user's organizations, for the next and previous organization keys. */
	userOrganizations: Schema.Array(SwitcherOrg),
	/** The member's unread notifications and the optimistic "Mark all as read" (`shell/notifications.ts`). */
	notifications: Notifications.Model,
	/** Desktop: the sidebar docked to its nav rail (`sidebar.toggle`). */
	isSidebarCollapsed: Schema.Boolean,
	/** The user's own presence (`PresenceProvider`). */
	presence: PresenceModel.Model,
	/** The desktop app's update check and install. */
	desktopUpdate: Updates.Model,
	/** The `channel.createDm` requests in flight, by `dmRequestKey`; a repeat of one is ignored. */
	creatingDms: Schema.Array(Schema.String),
	/** What the routed page says the member is looking at (`PageContext`), for the AI panel. */
	pageContext: Schema.NullOr(Assistant.Context),
	/** The badge last applied to the favicon or the desktop icon (none at load). */
	appliedBadge: Badge,
	pendingBadge: Schema.NullOr(Badge),
	/** A phone's sidebar sheet (chat, customers, settings, activity), opened from its top bar. */
	isSectionSheetOpen: Schema.Boolean,
	/** The org and user (`org:user`) whose channel list has loaded: until then the last screen's paint stays. */
	channelListLoaded: Schema.NullOr(Schema.String),
	/** The AI panel: open, and its width (null: the default). Stored on a wide screen. */
	assistant: AssistantStored,
	/** The open native modal (`modals.ts`); at most one, a new opening replaces it. */
	modal: Schema.NullOr(OpenModal),
	/** The number the next opening gets. */
	modalOpenings: Schema.Int,
	/** The last command palette: the page it opened on, a count that mounts a fresh one per open, and whether it is still open. */
	palette: Schema.NullOr(Schema.Struct({ page: PalettePage, opened: Schema.Int, isOpen: Schema.Boolean })),
})
export type AppModel = typeof AppModel.Type

/** The services the shell's Commands run on: its own, and the Router's navigation. */
type CommandServices =
	| Commands.CheckSession
	| Commands.FetchCurrentUser
	| Commands.SignOut
	| Commands.CreateDm
	| Notifications.MarkNotificationRead
	| Notifications.MarkOrganizationRead
	| PresenceUpdate.SendPresenceUpdate
	| PresenceUpdate.SendHeartbeat
	| Router.Push
	| Router.Replace
	| Router.Back
	| Router.Forward

export type AppCommand = Command.Command<AppMessage | Component.Noop, CommandServices>

// A step's result: the next Model and the Commands to run.
export interface Next {
	readonly model: AppModel
	readonly commands: ReadonlyArray<AppCommand>
}
type Step = (model: AppModel) => Next

/** No Commands: one shared empty list. */
const none: ReadonlyArray<AppCommand> = []

const unchanged: Step = (model) => ({ model, commands: none })
const command =
	(...commands: ReadonlyArray<AppCommand>): Step =>
	(model) => ({ model, commands })
const setModel =
	(f: (model: AppModel) => AppModel): Step =>
	(model) => ({ model: f(model), commands: none })

/** Runs the steps in order, each from the Model the one before returned. */
export const combine =
	(steps: ReadonlyArray<Step>): Step =>
	(model) =>
		steps.reduce<Next>(
			(next, step) => {
				const result = step(next.model)
				return { model: result.model, commands: [...next.commands, ...result.commands] }
			},
			{ model, commands: none },
		)

const isNoop = Schema.is(Component.Noop)

/** The toasts' Commands, their results wrapped in the shell's message. */
const toastCommands = (commands: ReadonlyArray<Toasts.ToastCommand>): ReadonlyArray<AppCommand> =>
	commands.map((cmd) =>
		Command.map(cmd, (result: Toasts.Message | Component.Noop) =>
			isNoop(result) ? result : AppMessage.GotToastsMessage({ message: result }),
		),
	)

/** Shows a toast (`toasts.ts`); a toast with a shown one's `id` replaces it. */
const showToast =
	(toast: ToastRequest): Step =>
	(model) => {
		const next = Toasts.push(model.toasts, toast)
		return { model: { ...model, toasts: next.model }, commands: toastCommands(next.commands) }
	}

const showToastIf = (toast: ToastRequest | null | undefined): Step =>
	toast === null || toast === undefined ? unchanged : showToast(toast)

const navigateTo = (route: AppRoute, options: { readonly replace?: boolean } = {}): Step =>
	command(
		(options.replace ? Router.replace(AppRoutes, route) : Router.push(AppRoutes, route)).pipe(
			Command.asNoop,
		),
	)

// DERIVED

export const resolvedThemeOf = (model: AppModel): ResolvedTheme =>
	resolveTheme(model.themePreference.mode, model.systemTheme)

export const currentUserOf = (model: AppModel): CurrentUser | null => currentUserOfSession(model.session)

export const organizationOf = (model: AppModel): Organization | null =>
	Option.getOrNull(Option.map(loadedOrgOf(model.org, model.route), (org) => org.organization))

export const memberOf = (model: AppModel): Member | null => memberOfOrg(model.org, model.route)

/** The org shell is up: the session, its user and the route's organization have loaded. */
export const isShellReady = (model: AppModel): boolean =>
	currentUserOf(model) !== null && Option.isSome(loadedOrgOf(model.org, model.route))

export const keysOf = (model: AppModel) =>
	appKeymap.resolve(model.keybindingOverrides, model.keyboardPlatform)

/** `usePermission().can(action)` in the route's organization. */
const can = (model: AppModel, action: Parameters<typeof canPerform>[2]): boolean => {
	const member = memberOf(model)
	return member !== null && canPerform(RPC_SCOPE_MAP, member.role, action)
}

/** A modal, the command palette or the phone's sidebar sheet holds the keyboard. */
export const isOverlayOpenOf = (model: AppModel): boolean =>
	model.modal !== null || model.palette?.isOpen === true

/** The tab title's, favicon's and desktop icon's badge (`platform/badge.ts`). */
export const badgeOfModel = (model: AppModel): Badge =>
	badgeOf({
		unreadMentionIds: model.unreadMentionIds,
		optimisticReadIds: model.notifications.optimisticReadIds,
		unreadChannels: model.channelData.unreadChannels,
		nowMs: model.nowMs,
	})

// SESSION

/** Automatic retries of a session check or `user.me` before the error screen waits for the user. */
export const MAX_AUTO_RETRIES = 3

/** Production builds skip the dev-only routes. Read once here, never inside `update`. */
const IS_PROD = import.meta.env.PROD

/** `beforeLoad` redirects and the signed-out gate, re-checked whenever the route or session changes. */
const redirect: Step = (model) =>
	Option.match(
		Option.orElse(routeRedirect(model.route, { isProd: IS_PROD }), () =>
			authRedirect(model.route, authOf(model.session), model.currentUrl),
		),
		{ onNone: () => unchanged(model), onSome: (route) => navigateTo(route, { replace: true })(model) },
	)

const sessionChanged: Step = redirect

/** `useAtomRefresh(userAtom)`: `user.me` again, keeping the user on screen while it runs. */
const refreshCurrentUser: Step = (model) =>
	model.session._tag !== "SignedIn"
		? unchanged(model)
		: Option.match(AsyncData.revalidateOrLoad(model.session.user), {
				onNone: () => unchanged(model),
				onSome: (user) => ({
					model: { ...model, session: Session.SignedIn({ user, retries: 0 }) },
					commands: [Commands.FetchCurrentUser.make({ delayed: false })],
				}),
			})

const signedInSession = Session.SignedIn({ user: AsyncData.Loading(), retries: 0 })

const changedAuth =
	(auth: "SignedIn" | "SignedOut"): Step =>
	(model) => {
		if (auth === "SignedOut")
			return model.session._tag === "SignedOut"
				? unchanged(model)
				: sessionChanged({ ...model, session: Session.SignedOut() })
		// A session check that confirms the session changes nothing; a new one loads its user,
		// unless the boot `user.me` is already on its way.
		if (model.session._tag === "SignedIn") return unchanged(model)
		const isFetchingUser = model.session._tag === "Loading" && model.session.isFetchingUser
		return combine([
			sessionChanged,
			isFetchingUser ? unchanged : command(Commands.FetchCurrentUser.make({ delayed: false })),
		])({ ...model, session: signedInSession })
	}

/** The API did not answer the session check. A signed-in session stays: only the boot check can stall. */
const failedCheckSession =
	(reason: CommonReason): Step =>
	(model) => {
		if (model.session._tag === "SignedIn" || model.session._tag === "SignedOut") return unchanged(model)
		const retries = model.session._tag === "Unreachable" ? model.session.retries : 0
		const isAutoRetried = retries < MAX_AUTO_RETRIES
		return {
			model: { ...model, session: Session.Unreachable({ reason, retries: retries + 1 }) },
			commands: isAutoRetried ? [Commands.CheckSession.make({ delayed: true })] : [],
		}
	}

/** `user.me` answered. Before the session check does, the answer settles the session too. */
const succeededFetchCurrentUser =
	(user: CurrentUser): Step =>
	(model) =>
		model.session._tag === "SignedOut"
			? unchanged(model)
			: sessionChanged({
					...model,
					session: Session.SignedIn({ user: AsyncData.Success({ data: user }), retries: 0 }),
				})

/** `user.me` failed. A transient failure is retried a few times; after that, or an ended session, it shows. */
const failedFetchCurrentUser =
	(reason: CommonReason): Step =>
	(model) => {
		// The boot `user.me` failed before the session check answered: that check fetches again if signed in.
		if (model.session._tag === "Loading")
			return unchanged({ ...model, session: Session.Loading({ isFetchingUser: false }) })
		if (model.session._tag !== "SignedIn") return unchanged(model)
		const { user, retries } = model.session
		// With a user on screen too (the remembered one, or the one being refreshed): the retries
		// run behind them, and a remembered user is only confirmed by an answer.
		if (isRetryableReason(reason) && retries < MAX_AUTO_RETRIES)
			return {
				model: { ...model, session: Session.SignedIn({ user, retries: retries + 1 }) },
				commands: [Commands.FetchCurrentUser.make({ delayed: true })],
			}
		const failed = Session.SignedIn({
			user: Option.match(AsyncData.getData(user), {
				onNone: () => AsyncData.Failure({ error: reason }),
				onSome: (data) => AsyncData.Stale({ error: reason, data }),
			}),
			retries,
		})
		// An ended session re-reads it: if it is gone, ChangedAuth sends the browser to sign-in.
		return combine([
			sessionChanged,
			reason === "SignedOut" ? command(Commands.CheckSession.make({ delayed: false })) : unchanged,
		])({ ...model, session: failed })
	}

// ORGANIZATION

const updatedOrganization =
	(orgSlug: string, organization: Organization | null): Step =>
	(model) => {
		const current = model.org
		if (current._tag === "None" || current.slug !== orgSlug) return unchanged(model)
		const next: OrgState =
			organization === null
				? OrgState.NotFound({ slug: orgSlug })
				: OrgState.Loaded({
						slug: orgSlug,
						organization,
						// The role belongs to one organization; another one's must not show until its own arrives.
						member:
							current._tag === "Loaded" && current.organization.id === organization.id
								? current.member
								: AsyncData.Loading(),
					})
		const isNew =
			next._tag === "Loaded" &&
			!(current._tag === "Loaded" && current.organization.id === next.organization.id)
		return {
			model: { ...model, org: next },
			commands:
				isNew && next._tag === "Loaded"
					? [Commands.RememberLastOrganization.make({ organizationId: next.organization.id })]
					: [],
		}
	}

/** The user's row in the loaded organization; a row for another organization is stale and ignored. */
const updatedMember =
	(organizationId: OrganizationId, member: Member | null): Step =>
	(model) => {
		const current = model.org
		if (current._tag !== "Loaded" || current.organization.id !== organizationId) return unchanged(model)
		return unchanged({
			...model,
			org: OrgState.Loaded({ ...current, member: AsyncData.Success({ data: member }) }),
		})
	}

// ROUTE

/** The route and URL the Router reports; the organization follows its slug. */
const withRoute = (model: AppModel, route: AppRoute): AppModel => ({
	...model,
	route,
	currentUrl: currentUrlOf(),
	org: orgStateFor(model.org, route),
	isSectionSheetOpen: false,
})

/** The browser's `pathname + search`: the URL as typed, with search keys the route does not model. */
export const currentUrlOf = (): string =>
	typeof location === "undefined" ? "/" : `${location.pathname}${location.search}`

// THEME

const isSameCustomization = (first: ThemeCustomization, second: ThemeCustomization) =>
	first.primary === second.primary &&
	first.grayPalette === second.grayPalette &&
	first.radius === second.radius

/** Re-applies when the resolved mode or the customization changed, and persists a user's choice. */
const transitionTheme =
	(next: (model: AppModel) => AppModel, shouldPersist: boolean): Step =>
	(previous) => {
		const model = next(previous)
		const resolved = resolvedThemeOf(model)
		const { customization } = model.themePreference
		const isApplied =
			resolved !== resolvedThemeOf(previous) ||
			!isSameCustomization(customization, previous.themePreference.customization)
		return {
			model,
			commands: [
				...(isApplied ? [Commands.ApplyTheme.make({ resolved, customization })] : []),
				...(shouldPersist
					? [Commands.SaveThemePreference.make({ preference: model.themePreference })]
					: []),
			],
		}
	}

const requestedTheme = (preference: ThemePreference): Step =>
	transitionTheme((model) => ({ ...model, themePreference: preference }), true)

const savingFailed = (title: string) =>
	showToast(errorToast(title, "It applies for now, but won't be remembered next time."))

// THE COMMAND PALETTE

/** Opens a fresh palette on `page` (today's `open`: no history), over one that is open. */
const openPalette =
	(page: PalettePage): Step =>
	(model) =>
		unchanged({ ...model, palette: { page, opened: (model.palette?.opened ?? 0) + 1, isOpen: true } })

/** A closed palette stays mounted: the Commands of its last pick (a link, a recent) still run. */
const closePalette: Step = (model) =>
	unchanged({ ...model, palette: model.palette === null ? null : { ...model.palette, isOpen: false } })

// PAGES' REQUESTS

/** Opens a native modal over whatever native modal is open (one visible at a time, as today). */
const openModal =
	(request: ModalRequest): Step =>
	(model) =>
		unchanged({
			...model,
			modal: { instance: model.modalOpenings, request },
			modalOpenings: model.modalOpenings + 1,
		})

const decodeModal = Schema.decodeUnknownOption(ModalRequest)

/** An app route is a navigation; another site opens in a new tab unless it replaces the page. */
const navigateHref = (href: string, replace = false): Step =>
	Option.match(routeOfHref(href), {
		onNone: () =>
			command(
				replace || isAppHref(href)
					? Commands.LoadExternal.make({ href })
					: Commands.OpenExternal.make({ href }),
			),
		onSome: (route) => navigateTo(route, { replace }),
	})

const setSoundSettings = (settings: SoundSettings): Step =>
	combine([
		setModel((model) => ({ ...model, soundSettings: settings })),
		command(Commands.SaveSoundSettings.make({ settings })),
	])

const setKeybindings = (overrides: Overrides): Step =>
	combine([
		setModel((model) => ({ ...model, keybindingOverrides: overrides })),
		command(Commands.SaveKeybindings.make({ overrides })),
	])

/** A page's, modal's or child's request of the app (`shared-screens/src/app/requests.ts`). */
export const appRequest = (request: AppRequest): Step =>
	Match.valueTags(request, {
		// An href the table can't route loads in full.
		Navigate: ({ href, replace, toast }) => combine([showToastIf(toast), navigateHref(href, replace)]),
		// The web reloads and leaves alike: the browser loads `href`.
		Reload: ({ href }) => command(Commands.LoadExternal.make({ href })),
		Leave: ({ href }) => command(Commands.LoadExternal.make({ href })),
		History: ({ direction }) =>
			command(
				(direction === "Back" ? Router.Back.make({}) : Router.Forward.make({})).pipe(Command.asNoop),
			),
		ShowToast: ({ toast }) => showToast(toast),
		// A kind the registry does not know is a page bug, not the user's: nothing opens.
		OpenModal: ({ modal }) =>
			Option.match(decodeModal(modal), {
				onNone: () => unchanged,
				onSome: (decoded) => (isNativeModal(decoded._tag) ? openModal(decoded) : unchanged),
			}),
		OpenCommandPalette: ({ page }) => openPalette(page),
		SignOut: () => command(Commands.SignOut.make({})),
		CreateDm: (dm) => requestedDmCreation(dm),
		SetTheme: ({ preference }) => requestedTheme(preference),
		SetSoundSettings: ({ settings }) => setSoundSettings(settings),
		SetKeybindings: ({ overrides }) => setKeybindings(overrides),
		RefreshCurrentUser: ({ toast }) => combine([showToastIf(toast), refreshCurrentUser]),
		CheckForUpdate: () => stepUpdates(Updates.check),
		InstallUpdate: () => stepUpdates(Updates.install),
		// The voice call reads these requests off the bus itself (`voice/host.ts`).
		JoinVoice: () => unchanged,
		ShowVoiceCall: () => unchanged,
	})

// TOASTS

/** A toast's close button, its timer, or its action button (the update toast's "Install & Restart"). */
const toastsMessage =
	(message: Toasts.Message): Step =>
	(model) => {
		const next = Toasts.update(model.toasts, message)
		const updated: Next = {
			model: { ...model, toasts: next.model },
			commands: toastCommands(next.commands),
		}
		return next.action === undefined ? updated : combine([() => updated, toastAction(next.action)])(model)
	}

const toastAction = (action: ToastAction): Step =>
	Match.value(action).pipe(
		Match.withReturnType<Step>(),
		Match.when("InstallUpdate", () => stepUpdates(Updates.install)),
		Match.exhaustive,
	)

// DESKTOP UPDATES

/** An update step and the toast that follows it. */
const stepUpdates =
	(step: (updates: Updates.Model) => Updates.Return): Step =>
	(model) => {
		const next = step(model.desktopUpdate)
		return combine([
			() => ({
				model: { ...model, desktopUpdate: next.model },
				commands: (next.commands ?? []).map((cmd) =>
					cmd.pipe(Command.map((message) => AppMessage.GotUpdatesMessage({ message }))),
				),
			}),
			showToastIf(next.toast),
		])(model)
	}

// NOTIFICATIONS AND PRESENCE

const stepNotifications =
	(message: Notifications.Message): Step =>
	(model) => {
		const next = Notifications.update(model.notifications, message)
		return {
			model: { ...model, notifications: next.model },
			commands: next.commands.map((cmd) =>
				Command.map(cmd, (result: Notifications.Message) =>
					AppMessage.GotNotificationsMessage({ message: result }),
				),
			),
		}
	}

const stepPresence =
	(step: (presence: PresenceModel.Model) => PresenceUpdate.Return): Step =>
	(model) => {
		const next = step(model.presence)
		return {
			model: { ...model, presence: next.model },
			commands: (next.commands ?? []).map((cmd) =>
				Command.map(cmd, (result: PresenceMessage.Message | Component.Noop) =>
					isNoop(result) ? result : AppMessage.GotPresenceMessage({ message: result }),
				),
			),
		}
	}

// DIRECT MESSAGES

/** One DM request: the member, in an org. */
export const dmRequestKey = (organizationId: OrganizationId, userId: UserId): string =>
	`${organizationId}:${userId}`

/** Each request's toasts share an id, so each replaces the previous: loading, then success or error. */
const dmToastId = (key: string) => `create-dm:${key}`

const setCreatingDm = (key: string, isCreating: boolean): Step =>
	setModel((model) => ({
		...model,
		creatingDms: [
			...model.creatingDms.filter((current) => current !== key),
			...(isCreating ? [key] : []),
		],
	}))

interface DmRequest {
	readonly organizationId: OrganizationId
	readonly orgSlug: string
	readonly userId: UserId
	readonly name: string
}

/** Requests run side by side, each with its own toast; a repeat of one still in flight is ignored. */
const requestedDmCreation =
	({ organizationId, orgSlug, userId, name }: DmRequest): Step =>
	(model) => {
		const key = dmRequestKey(organizationId, userId)
		return model.creatingDms.includes(key)
			? unchanged(model)
			: combine([
					setCreatingDm(key, true),
					showToast({
						...loadingToast(`Starting conversation with ${name}...`),
						id: dmToastId(key),
					}),
					command(Commands.CreateDm.make({ organizationId, orgSlug, userId, name })),
				])(model)
	}

/** Opens the new DM only while the user is still in its org; elsewhere the toast says it is ready. */
const succeededCreateDm =
	(dm: DmRequest & { readonly channelId: ChannelId }): Step =>
	(model) => {
		const key = dmRequestKey(dm.organizationId, dm.userId)
		return combine([
			setCreatingDm(key, false),
			showToast({ ...successToast(`Started conversation with ${dm.name}`), id: dmToastId(key) }),
			orgSlugOf(model.route) === dm.orgSlug
				? navigateTo(AppRoute.ChatChannel({ orgSlug: dm.orgSlug, channelId: dm.channelId }))
				: unchanged,
		])(model)
	}

const failedCreateDm = (organizationId: OrganizationId, userId: UserId, reason: CreateDmFailure): Step => {
	const key = dmRequestKey(organizationId, userId)
	return combine([
		setCreatingDm(key, false),
		showToast({
			...errorToastOf(
				toFailureMessage(reason, {
					AlreadyExists: {
						title: "You already have a conversation with them",
						description: "It will appear in your messages in a moment.",
					},
				}),
			),
			id: dmToastId(key),
		}),
	])
}

// THE AI PANEL

/** A phone's open panel is not remembered: the next load starts on the page. */
const savedAssistant: Step = (model) =>
	model.isMobile ? unchanged(model) : command(SaveAssistantPanel.make({ stored: model.assistant }))(model)

const openAssistant: Step = (model) =>
	model.assistant.isOpen
		? unchanged(model)
		: savedAssistant({ ...model, assistant: { ...model.assistant, isOpen: true } })

/** Focus goes back to the toggle; a phone's panel has none. */
const closeAssistant: Step = (model) =>
	!model.assistant.isOpen
		? unchanged(model)
		: combine([savedAssistant, model.isMobile ? unchanged : command(FocusAssistantToggle.make({}))])({
				...model,
				assistant: { ...model.assistant, isOpen: false },
			})

const toggleAssistant: Step = (model) => (model.assistant.isOpen ? closeAssistant : openAssistant)(model)

// INIT

export interface AppFlags {
	readonly themePreference: ThemePreference
	readonly systemTheme: ResolvedTheme
	readonly soundSettings: SoundSettings
	readonly keybindingOverrides: Overrides
	readonly keyboardPlatform: KeyboardPlatform
	readonly sessionStartMs: number
	readonly isMobile: boolean
	readonly rememberedUser: CurrentUser | null
	readonly aiPanel: AssistantStored
}

export const init = (route: AppRoute, flags: AppFlags): Next => {
	// An app route needs the user: ask for it, and the sync token, beside the session check.
	const isAppRoute = route._tag !== "NotFound" && !isPublicRoute(route)
	const model: AppModel = {
		route,
		currentUrl: currentUrlOf(),
		// The remembered user shows at once, from the local cache; the session check and
		// `user.me` below still decide whether the session is theirs.
		session:
			isAppRoute && flags.rememberedUser !== null
				? Session.SignedIn({ user: AsyncData.Refreshing({ data: flags.rememberedUser }), retries: 0 })
				: Session.Loading({ isFetchingUser: isAppRoute }),
		org: orgStateFor(OrgState.None(), route),
		isMobile: flags.isMobile,
		nowMs: flags.sessionStartMs,
		themePreference: flags.themePreference,
		systemTheme: flags.systemTheme,
		soundSettings: flags.soundSettings,
		keybindingOverrides: flags.keybindingOverrides,
		keyboardPlatform: flags.keyboardPlatform,
		sessionStartMs: flags.sessionStartMs,
		unreadMentionIds: [],
		toasts: Toasts.init(),
		channelData: ChannelData.init(),
		userOrganizations: [],
		notifications: Notifications.init(),
		isSidebarCollapsed: false,
		presence: PresenceModel.init(),
		desktopUpdate: Updates.init(),
		creatingDms: [],
		pageContext: null,
		isSectionSheetOpen: false,
		channelListLoaded: null,
		assistant: initialStored(flags.aiPanel, flags.isMobile),
		modal: null,
		modalOpenings: 0,
		palette: null,
		appliedBadge: NO_BADGE,
		pendingBadge: null,
	}
	return combine([
		(m) => ({
			model: m,
			commands: [
				Commands.ApplyTheme.make({
					resolved: resolvedThemeOf(m),
					customization: m.themePreference.customization,
				}),
			],
		}),
		redirect,
		isAppRoute
			? command(
					Commands.CheckSession.make({ delayed: false }),
					Commands.FetchCurrentUser.make({ delayed: false }),
					Commands.WarmAccessToken.make({}),
					Commands.WarmSyncObjects.make({
						userId: flags.rememberedUser?.id ?? null,
						channelId: chatChannelIdOf(route),
					}),
				)
			: command(Commands.CheckSession.make({ delayed: false })),
	])(model)
}

// UPDATE

// KEYS AND THE DESKTOP MENU

/** Discord's Alt+ArrowUp/Down: the sidebar's channel above or below the open one (Shift: unread only). */
const goToAdjacentChannel =
	(direction: ChannelNavigation.Direction, unreadOnly: boolean): Step =>
	(model) => {
		const orgSlug = orgSlugOf(model.route)
		const channelId = ChannelNavigation.adjacentChannel(
			model.channelData,
			chatChannelIdOf(model.route),
			direction,
			unreadOnly,
			model.nowMs,
		)
		return orgSlug === undefined || channelId === null
			? unchanged(model)
			: navigateTo(AppRoute.ChatChannel({ orgSlug, channelId }))(model)
	}

/** Discord's Mod+Alt+ArrowUp/Down: the organization above or below in the switcher, wrapping. */
const goToAdjacentOrganization =
	(step: 1 | -1): Step =>
	(model) => {
		const organizations = model.userOrganizations
		const currentId = organizationOf(model)?.id
		const index = organizations.findIndex((organization) => organization.id === currentId)
		const next =
			organizations.length < 2 || index === -1
				? undefined
				: organizations.at((index + step) % organizations.length)
		return next === undefined
			? unchanged(model)
			: navigateTo(organizationRoute(next, layoutOf(model.isMobile)))(model)
	}

/** Discord's Shift+Escape: every channel of this organization read, and the member's notifications. */
const markOrganizationRead: Step = (model) => {
	const organizationId = organizationOf(model)?.id
	return organizationId === undefined
		? unchanged(model)
		: stepNotifications(Notifications.Message.PressedMarkOrganizationRead({ organizationId }))(model)
}

/** Mod+Shift+D: docks the desktop sidebar to its nav rail and back; a phone's sidebar is the sheet. */
const toggleSidebar: Step = (model) =>
	unchanged(
		model.isMobile
			? { ...model, isSectionSheetOpen: !model.isSectionSheetOpen }
			: { ...model, isSidebarCollapsed: !model.isSidebarCollapsed },
	)

const inOrg =
	(to: (orgSlug: string) => AppRoute): Step =>
	(model) => {
		const orgSlug = orgSlugOf(model.route)
		return orgSlug === undefined ? unchanged(model) : navigateTo(to(orgSlug))(model)
	}

/** One step per `$orgSlug/layout.tsx` hotkey; the mapped type keeps it exhaustive. */
const hotkeySteps = {
	"commandPalette.open": () => openPalette("home"),
	// Straight into message search, as the hotkey's description says (Discord, Slack).
	"search.open": () => openPalette("search"),
	"channel.create": () => (model) =>
		can(model, "channel.create") ? openModal({ _tag: "NewChannel" })(model) : unchanged(model),
	"dm.create": () => openModal({ _tag: "CreateDm" }),
	"invite.email": () => openModal({ _tag: "EmailInvite" }),
	"channel.previous": () => goToAdjacentChannel("Previous", false),
	"channel.next": () => goToAdjacentChannel("Next", false),
	"channel.previousUnread": () => goToAdjacentChannel("Previous", true),
	"channel.nextUnread": () => goToAdjacentChannel("Next", true),
	// Unread counts are unread notifications (mentions, DMs, followed threads): the same channels.
	"mention.previous": () => goToAdjacentChannel("Previous", true),
	"mention.next": () => goToAdjacentChannel("Next", true),
	"organization.previous": () => goToAdjacentOrganization(-1),
	"organization.next": () => goToAdjacentOrganization(1),
	"organization.markRead": () => markOrganizationRead,
	"inbox.open": () => inOrg((orgSlug) => AppRoute.NotificationsMentions({ orgSlug })),
	"shortcuts.open": () => openModal({ _tag: "KeyboardShortcuts" }),
	"sidebar.toggle": () => toggleSidebar,
	"aiPanel.toggle": () => toggleAssistant,
	"history.back": () => appRequest(AppRequest.History({ direction: "Back" })),
	"history.forward": () => appRequest(AppRequest.History({ direction: "Forward" })),
} satisfies { readonly [K in LayoutHotkeyActionId]: () => Step }

export const pressedHotkey = (actionId: LayoutHotkeyActionId): Step => hotkeySteps[actionId]()

/** The desktop app menu (legacy `TauriMenuListener`). */
const pressedDesktopMenuItem = (item: DesktopMenuItem): Step =>
	Match.value(item).pipe(
		Match.withReturnType<Step>(),
		Match.when("OpenSettings", () => inOrg((orgSlug) => AppRoute.MySettingsDesktop({ orgSlug }))),
		Match.when("CheckForUpdates", () => stepUpdates(Updates.check)),
		Match.when("NewChannel", () => pressedHotkey("channel.create")),
		Match.when("Invite", () => pressedHotkey("invite.email")),
		Match.exhaustive,
	)

/** The shell's data belongs to the route's organization and the signed-in user. */
const withChannelScope = (model: AppModel): AppModel => {
	const channelData = ChannelData.setContext(model.channelData, {
		organizationId: organizationOf(model)?.id ?? null,
		currentUserId: currentUserOf(model)?.id ?? null,
	})
	return channelData === model.channelData ? model : { ...model, channelData }
}

/** The badge follows every change: the favicon or the desktop icon is set again when it moved. */
const withBadge = (next: Next): Next => {
	if (next.model.pendingBadge) return next
	const badge = badgeOfModel(next.model)
	const applied = next.model.appliedBadge
	return applied.mentionCount === badge.mentionCount && applied.hasUnread === badge.hasUnread
		? next
		: {
				model: { ...next.model, pendingBadge: badge },
				commands: [...next.commands, Commands.ApplyBadge.make({ badge })],
			}
}

export const update = (model: AppModel, message: AppMessage): Next => {
	const next = step(model, message)
	if (message._tag === "BadgeFinished" && !message.applied) return next
	const scoped = withChannelScope(next.model)
	return withBadge(scoped === next.model ? next : { ...next, model: scoped })
}

const step = (model: AppModel, message: AppMessage): Next =>
	Match.valueTags(message, {
		BadgeFinished: ({ applied }) => ({
			model: {
				...model,
				appliedBadge: applied && model.pendingBadge ? model.pendingBadge : model.appliedBadge,
				pendingBadge: null,
			},
			commands: [],
		}),
		ChangedRoute: ({ route }) => combine([redirect])(withRoute(model, route)),
		ChangedSystemTheme: ({ theme }) =>
			transitionTheme((current) => ({ ...current, systemTheme: theme }), false)(model),
		ChangedViewport: ({ isMobile }) => unchanged({ ...model, isMobile }),
		FailedSaveThemePreference: () => savingFailed("Couldn't save your theme")(model),
		FailedSaveSoundSettings: () => savingFailed("Couldn't save your sound settings")(model),
		FailedSaveKeybindings: () => savingFailed("Couldn't save your keybinds")(model),
		UpdatedRecentNotifications: ({ ids }) =>
			ids.length === 0 ? unchanged(model) : command(Commands.DeliverNotifications.make({ ids }))(model),
		UpdatedUnreadMentions: ({ ids }) => unchanged({ ...model, unreadMentionIds: ids }),
		ChangedAuth: ({ auth }) => changedAuth(auth)(model),
		FailedCheckSession: ({ reason }) => failedCheckSession(reason)(model),
		PressedRetrySession: () =>
			model.session._tag === "Unreachable"
				? {
						model: { ...model, session: Session.Loading({ isFetchingUser: false }) },
						commands: [Commands.CheckSession.make({ delayed: false })],
					}
				: unchanged(model),
		RejectedSession: () => command(Commands.CheckSession.make({ delayed: false }))(model),
		SucceededFetchCurrentUser: ({ user }) => succeededFetchCurrentUser(user)(model),
		FailedFetchCurrentUser: ({ reason }) => failedFetchCurrentUser(reason)(model),
		PressedRetryCurrentUser: () => refreshCurrentUser(model),
		// A full load of `/`: every collection, token and subscription starts over, signed out.
		SucceededSignOut: () => command(Commands.LoadExternal.make({ href: hrefOf(AppRoute.Root()) }))(model),
		FailedSignOut: ({ reason }) =>
			showToast(
				errorToastOf({
					title: "Failed to sign out",
					description: toFailureMessage(reason).description,
				}),
			)(model),
		UpdatedOrganization: ({ orgSlug, organization }) => updatedOrganization(orgSlug, organization)(model),
		// Only a slug still loading counts: data already on screen stays when its sync hiccups.
		StalledOrganization: ({ orgSlug }) =>
			model.org._tag === "Loading" && model.org.slug === orgSlug && !model.org.isStalled
				? unchanged({ ...model, org: OrgState.Loading({ slug: orgSlug, isStalled: true }) })
				: unchanged(model),
		PressedReload: () => command(Commands.Reload.make({}))(model),
		UpdatedMember: ({ organizationId, member }) => updatedMember(organizationId, member)(model),
		TickedClock: ({ nowMs }) => unchanged({ ...model, nowMs }),
		PressedDesktopMenuItem: ({ item }) => pressedDesktopMenuItem(item)(model),
		PressedHotkey: ({ actionId }) => pressedHotkey(actionId)(model),
		ReceivedAppRequest: ({ request }) => appRequest(request)(model),
		RequestedCloseModal: ({ instance }) =>
			model.modal?.instance === instance ? unchanged({ ...model, modal: null }) : unchanged(model),
		PressedMobileSearch: () => openPalette("search")(model),
		PressedMobileMenu: () => unchanged({ ...model, isSectionSheetOpen: true }),
		LoadedChannelList: ({ key }) => unchanged({ ...model, channelListLoaded: key }),
		DismissedSectionSheet: () => unchanged({ ...model, isSectionSheetOpen: false }),
		PressedAiPanelToggle: () => toggleAssistant(model),
		ResizedAssistantPanel: ({ width }) =>
			width === model.assistant.width
				? unchanged(model)
				: savedAssistant({ ...model, assistant: { ...model.assistant, width: Math.round(width) } }),
		RequestedCloseAssistantPanel: () => closeAssistant(model),
		RequestedClosePalette: () => closePalette(model),
		RequestedAiPanelFromPalette: () => openAssistant(model),
		PickedPaletteStatus: ({ status }) =>
			stepPresence((presence) => PresenceUpdate.pickStatus(presence, status))(model),
		GotToastsMessage: ({ message }) => toastsMessage(message)(model),
		GotChannelDataMessage: ({ message }) =>
			unchanged({ ...model, channelData: ChannelData.update(model.channelData, message) }),
		UpdatedUserOrganizations: ({ organizations }) =>
			unchanged({ ...model, userOrganizations: organizations }),
		GotNotificationsMessage: ({ message }) => stepNotifications(message)(model),
		PressedMarkAllRead: () => stepNotifications(Notifications.Message.ClickedMarkAllRead())(model),
		GotPresenceMessage: ({ message }) =>
			stepPresence((presence) => PresenceUpdate.update(presence, message))(model),
		GotUpdatesMessage: ({ message }) => stepUpdates((updates) => Updates.update(updates, message))(model),
		SucceededCreateDm: (dm) => succeededCreateDm(dm)(model),
		FailedCreateDm: ({ organizationId, userId, reason }) =>
			failedCreateDm(organizationId, userId, reason)(model),
		ChangedPageContext: ({ context }) => unchanged({ ...model, pageContext: context }),
	})
