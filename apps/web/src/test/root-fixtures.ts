import type { Overrides } from "~/lib/keybindings/keymap"
import { OrganizationId, OrganizationMemberId, UserId } from "@hazel/schema"
import { Schema } from "effect"
import { DEFAULT_SOUND_SETTINGS } from "../notification-sound"
import { type AppRoute, hrefOf, routeOfPath } from "../route"
import {
	type AppCommand,
	type AppFlags,
	type AppModel,
	currentUserOf,
	isShellReady,
	memberOf,
	organizationOf,
	resolvedThemeOf,
	init as shellInit,
	update as shellUpdate,
} from "../root/logic"
import { authOf } from "../root/state"
import { AppMessage } from "../root/message"
import type { CurrentUser, Member, Organization } from "../session"
import { defaultThemePreference, type ThemePreference } from "../theme"

/** Root fixtures: the shell (`root/logic.ts`) booted at a path, signed in, and its Commands as data. */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`

export const ada: CurrentUser = {
	id: Schema.decodeSync(UserId)(uuid(1)),
	firstName: "Ada",
	lastName: "Lovelace",
	email: "ada@hazel.test",
	avatarUrl: null,
	isOnboarded: true,
}

export const hazelOrg: Organization = {
	id: Schema.decodeSync(OrganizationId)(uuid(2)),
	name: "Hazel",
	slug: "hazel",
	logoUrl: null,
}

export const owner: Member = { id: Schema.decodeSync(OrganizationMemberId)(uuid(3)), role: "owner" }
export const plainMember: Member = { ...owner, role: "member" }

/** The route the Router reports for `path`. */
export const routeOf = (path: string): AppRoute => routeOfPath(path)

/** The shell reads `pathname + search` from the browser, as the Router left it. */
const goTo = (path: string) => {
	if (typeof history !== "undefined") history.replaceState(null, "", path)
}

export interface BootOptions {
	readonly themePreference?: ThemePreference
	readonly systemTheme?: "light" | "dark"
	readonly isMobile?: boolean
	readonly keybindingOverrides?: Overrides
	/** The last session's user (`app/remembered-user.ts`); none by default. */
	readonly rememberedUser?: CurrentUser
}

export const flagsOf = (options: BootOptions = {}): AppFlags => ({
	themePreference: options.themePreference ?? defaultThemePreference(),
	systemTheme: options.systemTheme ?? "light",
	soundSettings: DEFAULT_SOUND_SETTINGS,
	keybindingOverrides: options.keybindingOverrides ?? {},
	keyboardPlatform: "linux",
	sessionStartMs: 0,
	isMobile: options.isMobile ?? false,
	rememberedUser: options.rememberedUser ?? null,
	aiPanel: { isOpen: false, width: null },
})

// SHELL

/** The shell's `init` at `path` (the Model and its Commands). */
export const shellBootReturn = (path: string, options: BootOptions = {}) => {
	goTo(path)
	return shellInit(routeOf(path), flagsOf(options))
}

export const shellBoot = (path: string, options: BootOptions = {}): AppModel =>
	shellBootReturn(path, options).model

/** Folds AppMessages through the shell's update, dropping their Commands. */
export const shellAfter = (model: AppModel, messages: ReadonlyArray<AppMessage>): AppModel =>
	messages.reduce((current, message) => shellUpdate(current, message).model, model)

/** The Router moved to `path`: the shell's update for it (the Model and its Commands). */
export const shellNavigate = (model: AppModel, path: string) => {
	goTo(path)
	return shellUpdate(model, AppMessage.ChangedRoute({ route: routeOf(path) }))
}

/** What the auth, `user.me`, organization and member Subscriptions report for a signed-in owner. */
export const sessionMessages = (member: Member | null = owner): ReadonlyArray<AppMessage> => [
	AppMessage.ChangedAuth({ auth: "SignedIn" }),
	AppMessage.SucceededFetchCurrentUser({ user: ada }),
	AppMessage.UpdatedOrganization({ orgSlug: "hazel", organization: hazelOrg }),
	AppMessage.UpdatedMember({ organizationId: hazelOrg.id, member }),
]

/** The shell at `path` once the session has loaded. */
export const shellSignedIn = (path: string, member: Member | null = owner, options: BootOptions = {}) =>
	shellAfter(shellBoot(path, options), sessionMessages(member))

/** A Command as data: its name and args (an interrupt has none). */
export const callOf = (command: AppCommand | { readonly name: string; readonly args: unknown }) => ({
	name: command.name,
	args: "args" in command ? command.args : undefined,
})

export const namesOf = (commands: ReadonlyArray<AppCommand> | undefined): ReadonlyArray<string> =>
	(commands ?? []).map((command) => command.name)

export const callsOf = (commands: ReadonlyArray<AppCommand> | undefined) => (commands ?? []).map(callOf)

/** The Router navigations among `commands`, as `push /path` or `replace /path`. */
export const navigationsOf = (commands: ReadonlyArray<AppCommand> | undefined): ReadonlyArray<string> =>
	(commands ?? []).flatMap((command) => {
		const kind = command.name.endsWith("/Push")
			? "push"
			: command.name.endsWith("/Replace")
				? "replace"
				: null
		if (kind === null) return []
		const { route } = callOf(command).args as { readonly route: AppRoute }
		return [`${kind} ${hrefOf(route)}`]
	})

/** What the shell's state means to its parts: the session, the organization, the theme, the overlays. */
export const contextOf = (model: AppModel) => ({
	route: model.route,
	auth: authOf(model.session),
	currentUser: currentUserOf(model),
	organization: organizationOf(model),
	member: memberOf(model),
	isShellReady: isShellReady(model),
	themePreference: model.themePreference,
	resolvedTheme: resolvedThemeOf(model),
	isNativeModalOpen: model.modal !== null,
	isPaletteOpen: model.palette?.isOpen === true,
})

/** The toasts on screen, as they were asked for. */
export const toastsOf = (model: AppModel) => model.toasts.entries.map((entry) => entry.toast)
