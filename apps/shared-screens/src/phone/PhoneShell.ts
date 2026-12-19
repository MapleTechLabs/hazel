/**
 * The phone app (`docs/ios-native.md`): the system tab bar over one navigation stack per tab
 * (`app/screens`' `TABS`). A route opens as a push on the current tab, except a tab's own root,
 * which selects that tab. Each route draws its page from the registry every host shares
 * (`app/screens`), as the phone loads it (`./pages`). Every tab's screens stay alive while another
 * shows. It follows the session as it changes (`CurrentSession`): another organization starts its
 * tabs over, with no restart. Without a workspace it stands on the gate's route (`app/gate`):
 * sign-in when signed out, onboarding or the user's workspaces when signed in to none. Navigation,
 * toasts and modals included, reaches it as `ShellIntents`.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import * as Apple from "@hazel/ui/vocabulary/apple"
import { Content, Tessera } from "@hazel/ui/vocabulary/index"
import { Context, Duration, Effect, Layer, Match, Option, Schema, Stream } from "effect"
import { CurrentSession } from "../app/current-session"
import { ScreenInFront } from "../app/in-front"
import { Gate, gateOf } from "../app/gate"
import { AppToast, SignOut, SoundSettings, ThemePreference } from "../app/requests"
import { AppRoute, hrefOf, routeOfPath } from "../app/route"
import { AppTab, frameOf, Install, pageOf, TABS, tabOf } from "../app/screens"
import { Session } from "../app/session"
import { initialsOf } from "../channel-sidebar/model"
import { MessageId, UserId } from "@hazel/schema"
import { CustomerRawDataModal } from "../customers/modals/CustomerRawDataModal"
import { DeleteMessageModal } from "../modals/DeleteMessageModal"
import { CreateDmModal } from "../modals/CreateDmModal"
import { FeedbackModal } from "../modals/FeedbackModal"
import { ClearStatus, SetStatusModal } from "../modals/SetStatusModal"
import { moreHrefsOf } from "../org/pages/more/hrefs"
import { statusStream, UserStatus } from "../shell/queries"
import { VoiceCallGlance, VoicePresence } from "../app/voice"
import { IncomingCall } from "../voice/IncomingCall"
import { VoiceCall } from "../voice/VoiceCall"
import { VoicePanel } from "../voice/VoicePanel"
import { PhoneCallSheet } from "./call"
import { phonePage } from "./pages"
import { PhonePreferences } from "./preferences"

/** What the app asks of the shell: open, replace or leave a screen, or show a toast. */
export const ShellIntent = UiSchema.TaggedEnum({
	Open: { href: Schema.String },
	/** The top screen becomes `href` (a redirect): back skips it. */
	Replace: { href: Schema.String },
	Back: {},
	Toast: { toast: AppToast },
	/** One of the modals the phone draws (`PhoneModal`), over the current screen. */
	OpenModal: { modal: Schema.String },
	DeleteMessage: { messageId: MessageId },
	CustomerRawData: { json: Schema.String },
	Compose: { userId: Schema.optionalKey(UserId) },
})
export type ShellIntent = typeof ShellIntent.Type

/** Every navigation the screens and the host ask for, in order (the host's one queue). */
export class ShellIntents extends Context.Service<
	ShellIntents,
	{ readonly intents: Stream.Stream<ShellIntent> }
>()("hazel/phone/ShellIntents") {}

export const PhoneShellProps = Schema.Struct({
	/** The install the app runs against (fixed for a run: another install restarts the app). */
	install: Install,
	/**
	 * The system rings for the app's DM calls (CallKit, from a VoIP push): no card of the app's own
	 * then. Off where CallKit does not run (the simulator, China mainland).
	 */
	systemRings: Schema.Boolean,
})
export type PhoneShellProps = typeof PhoneShellProps.Type

/** Each tab's pushed screens, as hrefs (the root is the tab's own, from `TABS`). */
const Stacks = Schema.Record(AppTab, Schema.Array(Schema.String))
type Stacks = typeof Stacks.Type

const ShownToast = Schema.Struct({ id: Schema.Finite, toast: AppToast })

/** The modals the phone draws, by their `ModalRequest` tag; the host says "not yet" for the rest. */
export const PhoneModal = Schema.Literals(["SetStatus", "Feedback"])
export type PhoneModal = typeof PhoneModal.Type
export const isPhoneModal = Schema.is(PhoneModal)

/** The open modal, and the opening it is (each opening mounts fresh). */
const ShownModal = Schema.Union([
	Schema.Struct({ modal: PhoneModal, instance: Schema.Finite }),
	Schema.Struct({ modal: Schema.Literal("CustomerRawData"), json: Schema.String, instance: Schema.Finite }),
	Schema.Struct({ modal: Schema.Literal("DeleteMessage"), messageId: MessageId, instance: Schema.Finite }),
	Schema.Struct({
		modal: Schema.Literal("CreateDm"),
		userId: Schema.optional(UserId),
		instance: Schema.Finite,
	}),
])

export const PhoneShellModel = Schema.Struct({
	tab: AppTab,
	stacks: Stacks,
	/** Null until the host's session first arrives. */
	session: Schema.NullOr(Session),
	nowMs: Schema.Finite,
	toasts: Schema.Array(ShownToast),
	nextToastId: Schema.Finite,
	/** A link into another organization, opened once the session has moved there. */
	pendingHref: Schema.NullOr(Schema.String),
	/**
	 * Where the gate's sign-in comes back to: a page that asked to sign in first (an invitation's
	 * "Sign in", `/sign-in?redirect_url=…`); null for the app's home.
	 */
	returnTo: Schema.NullOr(Schema.String),
	/**
	 * The organization the stacks belong to. A session that loses its membership for a moment (the
	 * query reloading) and gets it back keeps them; only another organization starts them over.
	 */
	organizationId: Schema.NullOr(Schema.String),
	/** The app's theme and notification sounds (`PhonePreferences`); null until each first arrives. */
	theme: Schema.NullOr(ThemePreference),
	soundSettings: Schema.NullOr(SoundSettings),
	/** The modal over the screens, while one is open. */
	modal: Schema.NullOr(ShownModal),
	nextModalId: Schema.Finite,
	/** The signed-in user's status, for the account menu; null when none is set. */
	status: Schema.NullOr(UserStatus),
	/** The user's voice call at a glance (`VoicePresence`): its bar rides over the tab bar; null without one. */
	call: Schema.NullOr(VoiceCallGlance),
})
export type PhoneShellModel = typeof PhoneShellModel.Type

/** The screen in front: the current tab's top, or its root; null outside a workspace (one stack). */
const frontOf = (model: PhoneShellModel): string | null => {
	const orgSlug = model.session?.orgSlug ?? null
	if (orgSlug === null) return null
	const tab = TABS.find((candidate) => candidate.id === model.tab) ?? TABS[0]
	return model.stacks[model.tab].at(-1) ?? hrefOf(tab.root(orgSlug))
}

export const PhoneShellMessage = UiSchema.TaggedEnum({
	PickedTab: { id: Schema.String },
	/** The system popped the top `depth` screens (swipe back, the back button). */
	Popped: { depth: Schema.Finite },
	Intended: { intent: ShellIntent },
	ReceivedSession: { session: Session },
	ReceivedTheme: { theme: ThemePreference },
	ReceivedSoundSettings: { settings: SoundSettings },
	Ticked: { nowMs: Schema.Finite },
	DismissedToast: { id: Schema.Finite },
	/** `SwitchToOrganization`'s answer for the link it was asked for. */
	Switched: { ok: Schema.Boolean },
	/** A choice in the account menu (the avatar at every tab's bar end). */
	SelectedAccount: { entry: Schema.String },
	CompletedSignOut: {},
	/** The open modal asked to close (saved, cancelled, swiped away). */
	ClosedModal: { instance: Schema.Finite },
	UpdatedStatus: { status: Schema.NullOr(UserStatus) },
	/** `ClearStatus` from the account menu finished (its toast says how). */
	CompletedClearStatus: {},
	UpdatedCall: { call: Schema.NullOr(VoiceCallGlance) },
})
export type PhoneShellMessage = typeof PhoneShellMessage.Type

const isTab = Schema.is(AppTab)
const emptyStacks: Stacks = { home: [], dms: [], activity: [], more: [] }

export const initialModel = (nowMs: number): PhoneShellModel => ({
	tab: "home",
	stacks: emptyStacks,
	session: null,
	nowMs,
	toasts: [],
	nextToastId: 1,
	pendingHref: null,
	returnTo: null,
	organizationId: null,
	theme: null,
	soundSettings: null,
	modal: null,
	nextModalId: 1,
	status: null,
	call: null,
})

/** Opens `modal` over the screens, a fresh instance of it. */
export const openModal = (model: PhoneShellModel, modal: PhoneModal): PhoneShellModel => ({
	...model,
	modal: { modal, instance: model.nextModalId },
	nextModalId: model.nextModalId + 1,
})

/** Closes the modal opened as `instance`; a later one stays. */
export const closeModal = (model: PhoneShellModel, instance: number): PhoneShellModel =>
	model.modal?.instance === instance ? { ...model, modal: null } : model

/** A status as one line: its emoji and message, or null when none is set. */
export const statusLine = (status: UserStatus | null): string | null => {
	const line = [status?.emoji, status?.message].filter((part) => !!part).join(" ")
	return line === "" ? null : line
}

/**
 * The account menu (the avatar at every tab's bar end), as Slack's: who you are and your status on
 * top, your status's actions, your own settings, then feedback and signing out. Switching
 * workspace is the organization switcher's, at the bar's other end.
 */
export const accountMenuOf = (options: {
	readonly name: string
	readonly email: string
	readonly status: UserStatus | null
}): Content.MenuGroups => {
	const line = statusLine(options.status)
	return [
		{
			// A phone's menu header shows only its title: the status's emoji goes there, as a desk's card.
			title: options.status?.emoji ? `${options.name} ${options.status.emoji}` : options.name,
			subtitle: line ?? options.email,
			entries: [
				{ id: "status", label: line === null ? "Set a status" : "Edit status", icon: "emoji" },
				...(line === null
					? []
					: [{ id: "clear-status", label: "Clear status", icon: "close" } as const]),
			],
		},
		{
			entries: [
				{ id: "profile", label: "Profile", icon: "profiles" },
				{ id: "notifications", label: "Notifications", icon: "bell" },
				{ id: "appearance", label: "Appearance", icon: "paintbrush" },
			],
		},
		{ entries: [{ id: "feedback", label: "Feedback", icon: "support" }] },
		{ entries: [{ id: "sign-out", label: "Sign out", icon: "leave", destructive: true }] },
	]
}

const withStack = (
	stacks: Stacks,
	tab: AppTab,
	f: (stack: ReadonlyArray<string>) => ReadonlyArray<string>,
): Stacks => ({ ...stacks, [tab]: f(stacks[tab]) })

/**
 * Opens `href`: a tab's root selects that tab at its root; a screen already on this tab's stack is gone
 * back to (Media's "Files" returns to the Files under it, not a second copy); anything else is pushed.
 */
export const open = (model: PhoneShellModel, href: string): PhoneShellModel => {
	const route = routeOfPath(href)
	if (route._tag === "NotFound") return model
	// The gate's own page (onboarding's next step, sign-in again) is the tab's root: shown, it keeps
	// its own state, as a tab root does; from a screen pushed over it (sign-up's "Sign in"), it is back.
	if (gateRouteOf(model.session)?._tag === route._tag) {
		// Sign-in asked with a page to come back to: the gate's sign-in comes back there.
		const returnTo =
			route._tag === "SignIn"
				? Option.getOrElse(route.redirectUrl, () => model.returnTo)
				: model.returnTo
		const back = returnTo === model.returnTo ? model : { ...model, returnTo }
		return back.stacks[back.tab].length === 0 ? back : pop(back, back.stacks[back.tab].length)
	}
	// `/` (a "Go to Hazel" link, a bare deep link) is the workspace's home: the Home tab at its root,
	// as the web's root redirect sends a phone to its chat list.
	if (route._tag === "Root")
		return model.session?.orgSlug == null
			? model
			: open(model, hrefOf(AppRoute.ChatIndex({ orgSlug: model.session.orgSlug })))
	const tab = tabOf(route)
	if (tab !== null) return { ...model, tab, stacks: withStack(model.stacks, tab, () => []) }
	const path = hrefOf(route)
	const stack = model.stacks[model.tab]
	if (stack[stack.length - 1] === path) return model
	const below = stack.lastIndexOf(path)
	return {
		...model,
		stacks: withStack(model.stacks, model.tab, (pushed) =>
			below === -1 ? [...pushed, path] : pushed.slice(0, below + 1),
		),
	}
}

/**
 * The route the gate stands the shell on while the session has no workspace (`app/gate`); its
 * sign-in comes back to `returnTo`.
 */
export const gateRouteOf = (session: Session | null, returnTo: string | null = null): AppRoute | null => {
	if (session === null) return null
	const gate = gateOf(session, returnTo)
	return Gate.$is("SignIn")(gate) || Gate.$is("NoWorkspace")(gate) ? gate.route : null
}

/** Drops the top `depth` screens of the current tab. */
export const pop = (model: PhoneShellModel, depth: number): PhoneShellModel => ({
	...model,
	stacks: withStack(model.stacks, model.tab, (stack) => stack.slice(0, Math.max(0, stack.length - depth))),
})

/** The top screen becomes `href`; with none pushed, it opens. */
export const replace = (model: PhoneShellModel, href: string): PhoneShellModel =>
	model.stacks[model.tab].length === 0 ? open(model, href) : open(pop(model, 1), href)

/**
 * The session now: another organization starts the tabs over at their roots (by its id). One with
 * no membership keeps them (the workspace list shows meanwhile, with what was opened from it), so
 * the same organization coming back finds its screens where they were.
 */
export const receiveSession = (model: PhoneShellModel, session: Session): PhoneShellModel => {
	const organizationId = session.organization?.id ?? null
	if (model.session !== null && (organizationId === null || organizationId === model.organizationId))
		return { ...model, session }
	// The first session: what was opened while it loaded (a link the app was started with, an
	// invitation after sign-in) stays, on top of the gate or the workspace it lands in; a screen
	// of another workspace does not.
	if (model.session === null) {
		const first: PhoneShellModel = { ...model, session, organizationId }
		const isHere = (href: string) => otherOrganizationOf(first, href) === null
		const { home, dms, activity, more } = model.stacks
		// Signed out, a link into a workspace the app was started with waits for sign-in instead.
		const waiting = model.stacks[model.tab].findLast((href) => !isHere(href))
		const returnTo =
			session.auth === "SignedOut" && model.returnTo === null ? (waiting ?? null) : model.returnTo
		return {
			...first,
			returnTo,
			stacks: {
				home: home.filter(isHere),
				dms: dms.filter(isHere),
				activity: activity.filter(isHere),
				more: more.filter(isHere),
			},
		}
	}
	const moved: PhoneShellModel = {
		...model,
		session,
		tab: "home",
		stacks: emptyStacks,
		pendingHref: null,
		organizationId,
	}
	// The link that asked for this organization opens in it now.
	return model.pendingHref === null ? moved : open(moved, model.pendingHref)
}

/** The organization a route belongs to, when it is not the session's (a link into another one). */
export const otherOrganizationOf = (model: PhoneShellModel, href: string): string | null => {
	const route = routeOfPath(href)
	const slug = "orgSlug" in route ? route.orgSlug : null
	return slug !== null && model.session !== null && slug !== model.session.orgSlug ? slug : null
}

/**
 * A link opened: here, it opens; into another workspace, it is pending while the session moves
 * there (`switchTo`, so the session that answers finds it); signed out, it waits for sign-in,
 * which comes back to it.
 */
export const openLink = (
	model: PhoneShellModel,
	href: string,
): { readonly model: PhoneShellModel; readonly switchTo: string | null } => {
	const orgSlug = otherOrganizationOf(model, href)
	if (orgSlug === null) return { model: open(model, href), switchTo: null }
	if (model.session?.auth === "SignedOut") return { model: { ...model, returnTo: href }, switchTo: null }
	return { model: { ...model, pendingHref: href }, switchTo: orgSlug }
}

/** Moves the session to the organization at `orgSlug` (`CurrentSession.switchTo`). */
export class SwitchToOrganization extends Command.Service<SwitchToOrganization>()(
	"hazel/phone/SwitchToOrganization",
	{ args: { orgSlug: Schema.String }, success: PhoneShellMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(CurrentSession),
			(session) =>
				({ orgSlug }) =>
					Effect.map(session.switchTo(orgSlug), (ok) => PhoneShellMessage.Switched({ ok })),
		),
	)
}

/** Shows `toast`; one with the `id` of a shown toast replaces it in place. */
export const showToast = (model: PhoneShellModel, toast: AppToast): PhoneShellModel => ({
	...model,
	toasts: [
		...model.toasts.filter((shown) => toast.id === undefined || shown.toast.id !== toast.id),
		{ id: model.nextToastId, toast },
	],
	nextToastId: model.nextToastId + 1,
})

/** How long a toast stays up; a sticky or loading one stays until it is dismissed or replaced. */
const TOAST_DURATION = Duration.seconds(4)

const expires = (toast: AppToast) => toast.isSticky !== true && toast.intent !== "loading"

/** Closes the toast shown as `id` once `TOAST_DURATION` has passed (the renderer leaves it to the view). */
export class ExpireToast extends Command.Service<ExpireToast>()("hazel/phone/ExpireToast", {
	args: { id: Schema.Finite },
	success: PhoneShellMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ id }) =>
			Effect.as(Effect.sleep(TOAST_DURATION), PhoneShellMessage.DismissedToast({ id })),
		),
	)
}

/** A screen stays alive while it is a tab's root or in a tab's stack (`h.keepAlive`'s predicate). */
const isLive = ({ key, model }: { readonly key: string; readonly model: PhoneShellModel }) => {
	const route = routeOfPath(key)
	// A tab root of this organization only: another's (before a switch) goes with its queries.
	const isOwnRoot = tabOf(route) !== null && "orgSlug" in route && route.orgSlug === model.session?.orgSlug
	return isOwnRoot || TABS.some((tab) => model.stacks[tab.id].includes(key))
}

/** The screens of `stack` that belong to no workspace (onboarding, an invitation), shown without one. */
export const outsideWorkspace = (stack: ReadonlyArray<string>): ReadonlyArray<string> =>
	stack.filter((href) => !("orgSlug" in routeOfPath(href)))

/** How often relative times move on. */
const TICK = Duration.seconds(30)

const toneOf = (intent: AppToast["intent"]) =>
	Match.value(intent).pipe(
		Match.when("success", () => "success" as const),
		Match.when("error", () => "danger" as const),
		Match.when("warning", () => "warning" as const),
		Match.orElse(() => "neutral" as const),
	)

const PhoneShellDef = Tessera.component({
	name: "PhoneShell",
	props: PhoneShellProps,
	model: PhoneShellModel,
	message: PhoneShellMessage,
})

/** Shows `shown` over `base` (the model now by default) and, unless it stays, closes it later. */
const show =
	(shown: AppToast, base?: PhoneShellModel) =>
	($: Parameters<ReturnType<typeof PhoneShellDef.update>>[0]) => {
		const model = base ?? $.model
		const next = $.set(showToast(model, shown))
		return expires(shown) ? next.run(ExpireToast.make({ id: model.nextToastId })) : next
	}

const toast = (title: string, base?: PhoneShellModel) =>
	show({ intent: "info", title, description: null }, base)

const PhoneShellNoDeps = PhoneShellDef.make({
	init: () => initialModel(Date.now()),
	update: {
		// The selected tab again goes back to its root, as every iOS app's tab bar does.
		PickedTab: ($, { id }) => {
			if (!isTab(id)) return $.model
			if (id === $.model.tab) return { ...$.model, stacks: withStack($.model.stacks, id, () => []) }
			return { ...$.model, tab: id }
		},
		Popped: ($, { depth }) => pop($.model, depth),
		Intended: ($, { intent }) =>
			Match.valueTags(intent, {
				Open: ({ href }) => {
					if (routeOfPath(href)._tag === "NotFound") return toast("This page isn't in the app")($)
					const { model, switchTo } = openLink($.model, href)
					return switchTo === null
						? model
						: $.set(model).run(SwitchToOrganization.make({ orgSlug: switchTo }))
				},
				// As `Open`: a path the table lacks says so, never just drops the screen it replaces.
				Replace: ({ href }) =>
					routeOfPath(href)._tag === "NotFound"
						? toast("This page isn't in the app")($)
						: replace($.model, href),
				Back: () => pop($.model, 1),
				Toast: ({ toast: shown }) => show(shown)($),
				CustomerRawData: ({ json }) => ({
					...$.model,
					modal: { modal: "CustomerRawData" as const, json, instance: $.model.nextModalId },
					nextModalId: $.model.nextModalId + 1,
				}),
				DeleteMessage: ({ messageId }) => ({
					...$.model,
					modal: { modal: "DeleteMessage" as const, messageId, instance: $.model.nextModalId },
					nextModalId: $.model.nextModalId + 1,
				}),
				Compose: ({ userId }) => ({
					...$.model,
					modal: { modal: "CreateDm" as const, userId, instance: $.model.nextModalId },
					nextModalId: $.model.nextModalId + 1,
				}),
				OpenModal: ({ modal }) => (isPhoneModal(modal) ? openModal($.model, modal) : $.model),
			}),
		ReceivedSession: ($, { session }) => receiveSession($.model, session),
		ReceivedTheme: ($, { theme }) => ({ ...$.model, theme }),
		ReceivedSoundSettings: ($, { settings }) => ({ ...$.model, soundSettings: settings }),
		Ticked: ($, { nowMs }) => ({ ...$.model, nowMs }),
		Switched: ($, { ok }) =>
			ok ? $.model : toast("You're not in that workspace", { ...$.model, pendingHref: null })($),
		SelectedAccount: ($, { entry }) => {
			const orgSlug = $.model.session?.orgSlug ?? null
			const link = (pick: (hrefs: ReturnType<typeof moreHrefsOf>) => string) =>
				orgSlug === null ? $.model : open($.model, pick(moreHrefsOf(orgSlug)))
			return Match.value(entry).pipe(
				Match.when("status", () => openModal($.model, "SetStatus")),
				Match.when("clear-status", () =>
					$.run(
						ClearStatus.make({}).pipe(
							Command.map(() => PhoneShellMessage.CompletedClearStatus()),
						),
					),
				),
				Match.when("profile", () => link((hrefs) => hrefs.profile)),
				Match.when("notifications", () => link((hrefs) => hrefs.notifications)),
				Match.when("appearance", () => link((hrefs) => hrefs.appearance)),
				Match.when("feedback", () => openModal($.model, "Feedback")),
				Match.when("sign-out", () =>
					$.run(SignOut.make({}).pipe(Command.map(() => PhoneShellMessage.CompletedSignOut()))),
				),
				Match.orElse(() => $.model),
			)
		},
		CompletedSignOut: ($) => $.model,
		ClosedModal: ($, { instance }) => closeModal($.model, instance),
		UpdatedStatus: ($, { status }) => ({ ...$.model, status }),
		CompletedClearStatus: ($) => $.model,
		UpdatedCall: ($, { call }) => ({ ...$.model, call }),
		DismissedToast: ($, { id }) => ({
			...$.model,
			toasts: $.model.toasts.filter((shown) => shown.id !== id),
		}),
	},
	subscriptions: ({ model }) => [
		Subscription.make("status", [model.session?.user?.id ?? null], ([userId]) =>
			userId === null
				? Stream.empty
				: statusStream(userId, (status) => PhoneShellMessage.UpdatedStatus({ status })),
		),
		Subscription.make(
			"intents",
			Stream.unwrap(
				ShellIntents.useSync(({ intents }) =>
					Stream.map(intents, (intent) => PhoneShellMessage.Intended({ intent })),
				),
			),
		),
		Subscription.make(
			"session",
			Stream.unwrap(
				CurrentSession.useSync(({ changes }) =>
					Stream.map(changes, (session) => PhoneShellMessage.ReceivedSession({ session })),
				),
			),
		),
		Subscription.make(
			"theme",
			Stream.unwrap(
				PhonePreferences.useSync(({ theme }) =>
					Stream.map(theme, (theme) => PhoneShellMessage.ReceivedTheme({ theme })),
				),
			),
		),
		Subscription.make(
			"sounds",
			Stream.unwrap(
				PhonePreferences.useSync(({ sounds }) =>
					Stream.map(sounds, (settings) => PhoneShellMessage.ReceivedSoundSettings({ settings })),
				),
			),
		),
		// The call at a glance, for its bar (`VoiceCall` reports it); a host without calls has none.
		Subscription.make(
			"call",
			Stream.unwrap(
				Effect.map(
					Effect.serviceOption(VoicePresence),
					Option.match({
						onNone: () => Stream.empty,
						onSome: ({ call }) =>
							Stream.map(call, (call) => PhoneShellMessage.UpdatedCall({ call })),
					}),
				),
			),
		),
		// The screen the user sees, so a kept page under it (or in another tab) knows it is covered.
		Subscription.make("front", [frontOf(model)], ([href]) =>
			Stream.unwrap(
				Effect.map(
					Effect.serviceOption(ScreenInFront),
					Option.match({
						onNone: () => Stream.empty,
						onSome: (front) => Stream.drain(Stream.fromEffect(front.set(href))),
					}),
				),
			),
		),
		Subscription.make(
			"clock",
			Stream.tick(TICK).pipe(Stream.map(() => PhoneShellMessage.Ticked({ nowMs: Date.now() }))),
		),
	],
	view: (h, model) => {
		const { session, theme, soundSettings } = model
		// Until the session is known (who is signed in, their organizations synced), the spinner.
		if (
			session === null ||
			theme === null ||
			soundSettings === null ||
			Gate.$is("Wait")(gateOf(session, null))
		)
			return h.screen.surface("page").children(h.progress.style("spinner"))
		const { install } = h.props
		// The call's full view, over everything; it steps aside when the app goes somewhere else.
		const callSheet = PhoneCallSheet(h, {
			key: "call",
			props: {
				routeKey: `${model.tab}:${model.stacks[model.tab].at(-1) ?? ""}`,
				nowMs: model.nowMs,
				cdnUrl: install.cdnUrl,
				linkPreviewUrl: install.linkPreviewUrl,
			},
		})
		// The call's one row: it draws nothing without a call.
		const callBar = VoicePanel(h, { key: "voice-bar", props: { layout: "bar" } })
		const shell = () => {
			// A route's page from the registry; kept alive while it is in a stack or a tab's root, so
			// another tab, or a screen pushed over it, finds it as it was left.
			const callOf = (route: AppRoute) =>
				pageOf({
					route,
					session,
					layout: "stacked",
					nowMs: model.nowMs,
					install: h.props.install,
					theme,
					soundSettings,
				})
			const screen = (href: string) => {
				const route = routeOfPath(href)
				const call = callOf(route)
				// A page waiting on the session (its organization) shows the screen's spinner meanwhile.
				const kept = h.keepAlive(isLive, (s) =>
					call === null
						? s.screen.key(href).surface("page").children(s.progress.style("spinner"))
						: phonePage(s, href, call),
				)
				// A page the web frames in its shell gets the phone's screen (its bar names it).
				const frame = frameOf(route)
				return frame === null
					? kept
					: h.screen
							.key(`${href}:frame`)
							.title(frame)
							.surface("page")
							.annotate(Tessera.Presentation, "adaptive")
							.annotate(Apple.NavigationTitle, "inline")
							.children(kept)
			}
			// No workspace (`app/gate`): signed out, the sign-in page; signed in to none (no membership
			// here any more, or an organization with no slug yet, whose routes need one), onboarding or
			// the user's organizations, under what was opened from them (creating a workspace, its slug
			// setup, an invitation, signing up); a workspace's own screens wait for it.
			const gateRoute = gateRouteOf(session, model.returnTo)
			if (gateRoute !== null || session.organization === null || session.orgSlug === null) {
				const root = gateRoute ?? AppRoute.SelectOrganization()
				const page = callOf(root)
				const navigation = h.navigation
					.annotate(Tessera.Presentation, "adaptive")
					.key(`gate:${root._tag}`)
					.on("pop", ({ depth }) => PhoneShellMessage.Popped({ depth }))
					.children(
						page === null ? null : phonePage(h, hrefOf(root), page),
						...outsideWorkspace(model.stacks[model.tab]).map(screen),
					)
				// A call outlives the workspace (a membership reloading, or lost mid-call): with no tab
				// bar to ride on, its bar sits over the screens.
				return h.stack.key("no-workspace").density("none").children(callBar, navigation, callSheet)
			}
			const tab = TABS.find((candidate) => candidate.id === model.tab) ?? TABS[0]
			// Slack's: the signed-in user's avatar at every tab's bar end, their settings and sign-out.
			const me = session.user
			const myName = me === null ? "" : `${me.firstName} ${me.lastName}`.trim()
			const account =
				me === null
					? null
					: h.menu
							.key("account")
							.label("Account")
							.entries(
								accountMenuOf({
									name: myName || me.email,
									email: me.email,
									status: model.status,
								}),
							)
							.on("select", ({ id }) => PhoneShellMessage.SelectedAccount({ entry: id }))
							.trigger(
								h.avatar
									.name(myName)
									.initials(initialsOf(myName))
									.src(me.avatarUrl ?? undefined)
									.size("small"),
							)
			// The open modal, over the current screen; it closes itself (`RequestedClose`).
			const shown = model.modal
			const modal =
				shown === null
					? []
					: [
							Match.value(shown.modal).pipe(
								Match.when("CreateDm", () =>
									CreateDmModal(h, {
										key: `modal:${shown.instance}`,
										props:
											shown.modal === "CreateDm" && shown.userId
												? { session, initialUserId: shown.userId }
												: { session },
										onEmit: {
											RequestedClose: () =>
												PhoneShellMessage.ClosedModal({ instance: shown.instance }),
										},
									}),
								),
								Match.when("CustomerRawData", () =>
									shown.modal === "CustomerRawData"
										? CustomerRawDataModal(h, {
												key: `modal:${shown.instance}`,
												props: { json: shown.json },
												onEmit: {
													RequestedClose: () =>
														PhoneShellMessage.ClosedModal({
															instance: shown.instance,
														}),
												},
											})
										: null,
								),
								Match.when("DeleteMessage", () =>
									shown.modal === "DeleteMessage"
										? DeleteMessageModal(h, {
												key: `modal:${shown.instance}`,
												props: { messageId: shown.messageId },
												onEmit: {
													RequestedClose: () =>
														PhoneShellMessage.ClosedModal({
															instance: shown.instance,
														}),
												},
											})
										: null,
								),
								Match.when("SetStatus", () =>
									SetStatusModal(h, {
										key: `modal:${shown.instance}`,
										props: { session, nowMs: model.nowMs },
										onEmit: {
											RequestedClose: () =>
												PhoneShellMessage.ClosedModal({ instance: shown.instance }),
										},
									}),
								),
								Match.when("Feedback", () =>
									FeedbackModal(h, {
										key: `modal:${shown.instance}`,
										props: {},
										onEmit: {
											RequestedClose: () =>
												PhoneShellMessage.ClosedModal({ instance: shown.instance }),
										},
									}),
								),
								Match.exhaustive,
							),
						]
			const toasts = model.toasts.map(({ id, toast }) =>
				h.toast
					.key(`toast:${id}`)
					.open(true)
					.tone(toneOf(toast.intent))
					.title(toast.title)
					.description(toast.description ?? undefined)
					.loading(toast.intent === "loading")
					.on("dismiss", PhoneShellMessage.DismissedToast({ id })),
			)
			const bar = h.tabBar
				.annotate(Tessera.Presentation, "adaptive")
				.tabs(TABS.map((each) => ({ id: each.id, label: each.label, icon: each.icon })))
			// A DM ringing: a card over the screens, where the system does not ring for the app (CallKit).
			const ring =
				me === null
					? null
					: IncomingCall(h, {
							key: "incoming-call",
							props: {
								organizationId: session.organization.id,
								userId: me.id,
								orgSlug: session.orgSlug,
								soundEnabled: soundSettings.enabled,
								soundVolume: soundSettings.volume,
								ringsElsewhere: h.props.systemRings,
							},
						})
			return (model.call === null ? bar : bar.accessory(callBar))
				.selected(model.tab)
				.on("change", ({ id }) => PhoneShellMessage.PickedTab({ id }))
				.children(
					ring,
					h.navigation
						.annotate(Tessera.Presentation, "adaptive")
						.key(model.tab)
						.pushedTabBar("hidden")
						.rootToolbar(account)
						.on("pop", ({ depth }) => PhoneShellMessage.Popped({ depth }))
						.children(
							screen(hrefOf(tab.root(session.orgSlug))),
							...model.stacks[model.tab].map(screen),
						),
					...modal,
					callSheet,
					...toasts,
				)
		}
		// The call wraps the shell (`VoiceCall`), so it outlives every tab and screen; its bar and
		// full view read it from below.
		return VoiceCall(h, {
			key: "voice",
			props: {
				orgSlug: session.orgSlug ?? "",
				soundEnabled: soundSettings.enabled,
				soundVolume: soundSettings.volume,
			},
			view: shell,
		})
	},
})

export const PhoneShell = PhoneShellNoDeps.pipe(
	Component.provide(Layer.mergeAll(SwitchToOrganization.layer, ExpireToast.layer, ClearStatus.layer)),
)
