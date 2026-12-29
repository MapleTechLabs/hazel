/**
 * What a page asks the app for, one Command each. Each is silent to the page: the host decides what it
 * means, through the `send` it gives `appRequestsLayer`.
 */
import { Command, Component, UiSchema } from "@effect/ui"
import { Theme } from "@hazel/domain/models"
import { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Context, Effect, Layer, Match, Schema } from "effect"
import { Overrides } from "../lib/keybindings/keymap"
import { Navigator } from "./navigator"
import { type OpenProviderPage, ProviderPage } from "./provider-page"

/** A toast (sonner's options): a later one with the same `id` replaces it in place. */
export const AppToast = Schema.Struct({
	intent: Schema.Literals(["success", "error", "info", "warning", "loading"]),
	title: Schema.String,
	description: Schema.NullOr(Schema.String),
	id: Schema.optionalKey(Schema.String),
	/** A button that reports `key` to the app and closes the toast. */
	action: Schema.optionalKey(
		Schema.Struct({ label: Schema.String, key: Schema.Literals(["InstallUpdate"]) }),
	),
	/** Stays until dismissed. */
	isSticky: Schema.optionalKey(Schema.Boolean),
})
export type AppToast = typeof AppToast.Type

/** What the user picked: the system's appearance, or always light or dark. */
export const ThemeMode = Schema.Literals(["system", "light", "dark"])
export type ThemeMode = typeof ThemeMode.Type

/** The brand colour, gray palette and radius. */
export const ThemeCustomization = Schema.Struct({
	primary: Theme.HexColor,
	grayPalette: Theme.GrayPalette,
	radius: Theme.RadiusPreset,
})
export type ThemeCustomization = typeof ThemeCustomization.Type

/** The app's theme, which every host keeps and my settings change (`SetTheme`). */
export const ThemePreference = Schema.Struct({ mode: ThemeMode, customization: ThemeCustomization })
export type ThemePreference = typeof ThemePreference.Type

export const SoundFile = Schema.Literals(["notification01", "notification03"])
export type SoundFile = typeof SoundFile.Type

/** The notification sounds, which every host keeps and my settings change (`SetSoundSettings`). */
export const SoundSettings = Schema.Struct({
	enabled: Schema.Boolean,
	volume: Schema.Finite,
	soundFile: SoundFile,
	cooldownMs: Schema.Finite,
})
export type SoundSettings = typeof SoundSettings.Type

/** The sounds before the user changes them, on every host. */
export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
	enabled: true,
	volume: 0.5,
	soundFile: "notification01",
	cooldownMs: 1000,
}

export const PalettePage = Schema.Literals([
	"home",
	"search",
	"join-channel",
	"create-channel",
	"status",
	"appearance",
])
export type PalettePage = typeof PalettePage.Type

/** A modal by its kind in the host's registry, with that kind's fields; the host checks them. */
export interface ModalRequest {
	readonly _tag: string
	readonly [field: string]: unknown
}
export const ModalRequest = Schema.declare(
	(input: unknown): input is ModalRequest =>
		typeof input === "object" && input !== null && typeof (input as { _tag?: unknown })._tag === "string",
	{ identifier: "ModalRequest" },
)

const fields = {
	/** An in-app href (`/acme/chat/c1`); `toast` shows with the navigation. */
	Navigate: { href: Schema.String, replace: Schema.Boolean, toast: Schema.optionalKey(AppToast) },
	/** The app starts over at one of its own paths (`/`, `/acme`), every query and sync anew (after joining a workspace). */
	Reload: { href: Schema.String },
	/** Leaves the app for another page: a download, an OAuth redirect, the server's sign-in. */
	Leave: { href: Schema.String },
	History: { direction: Schema.Literals(["Back", "Forward"]) },
	ShowToast: { toast: AppToast },
	OpenModal: { modal: ModalRequest },
	OpenCommandPalette: { page: PalettePage },
	SignOut: {},
	/** The app creates the DM and opens it, so its toast resolves after the page is gone. */
	CreateDm: { organizationId: OrganizationId, orgSlug: Schema.String, userId: UserId, name: Schema.String },
	SetTheme: { preference: ThemePreference },
	SetSoundSettings: { settings: SoundSettings },
	SetKeybindings: { overrides: Overrides },
	/** `user.me` again (after an avatar change), with the toast that goes with it. */
	RefreshCurrentUser: { toast: Schema.optionalKey(AppToast) },
	CheckForUpdate: {},
	InstallUpdate: {},
	/**
	 * Join `channelId`'s voice call; a host without voice says so. `name` is what the host calls the
	 * call while it runs: the channel's title as its header shows it.
	 */
	JoinVoice: { channelId: ChannelId, name: Schema.String },
	/**
	 * Show the call the user is in, in full, if it is `channelId`'s: the sidebar's call row. It joins
	 * nothing: with no such call (it just ended) nothing happens.
	 */
	ShowVoiceCall: { channelId: ChannelId },
} as const

/** Every request, as the host receives it. */
export const AppRequest = UiSchema.TaggedEnum(fields)
export type AppRequest = typeof AppRequest.Type

export class Navigate extends Command.Service<Navigate>()("hazel/app/Navigate", {
	args: fields.Navigate,
	success: Component.Noop,
}) {}

export class Reload extends Command.Service<Reload>()("hazel/app/Reload", {
	args: fields.Reload,
	success: Component.Noop,
}) {}

export class Leave extends Command.Service<Leave>()("hazel/app/Leave", {
	args: fields.Leave,
	success: Component.Noop,
}) {}

export class History extends Command.Service<History>()("hazel/app/History", {
	args: fields.History,
	success: Component.Noop,
}) {}

export class ShowToast extends Command.Service<ShowToast>()("hazel/app/ShowToast", {
	args: fields.ShowToast,
	success: Component.Noop,
}) {}

export class OpenModal extends Command.Service<OpenModal>()("hazel/app/OpenModal", {
	args: fields.OpenModal,
	success: Component.Noop,
}) {}

export class OpenCommandPalette extends Command.Service<OpenCommandPalette>()(
	"hazel/app/OpenCommandPalette",
	{
		args: fields.OpenCommandPalette,
		success: Component.Noop,
	},
) {}

export class SignOut extends Command.Service<SignOut>()("hazel/app/SignOut", {
	args: fields.SignOut,
	success: Component.Noop,
}) {}

export class CreateDm extends Command.Service<CreateDm>()("hazel/app/CreateDm", {
	args: fields.CreateDm,
	success: Component.Noop,
}) {}

export class SetTheme extends Command.Service<SetTheme>()("hazel/app/SetTheme", {
	args: fields.SetTheme,
	success: Component.Noop,
}) {}

export class SetSoundSettings extends Command.Service<SetSoundSettings>()("hazel/app/SetSoundSettings", {
	args: fields.SetSoundSettings,
	success: Component.Noop,
}) {}

export class SetKeybindings extends Command.Service<SetKeybindings>()("hazel/app/SetKeybindings", {
	args: fields.SetKeybindings,
	success: Component.Noop,
}) {}

export class RefreshCurrentUser extends Command.Service<RefreshCurrentUser>()(
	"hazel/app/RefreshCurrentUser",
	{
		args: fields.RefreshCurrentUser,
		success: Component.Noop,
	},
) {}

export class CheckForUpdate extends Command.Service<CheckForUpdate>()("hazel/app/CheckForUpdate", {
	args: fields.CheckForUpdate,
	success: Component.Noop,
}) {}

export class InstallUpdate extends Command.Service<InstallUpdate>()("hazel/app/InstallUpdate", {
	args: fields.InstallUpdate,
	success: Component.Noop,
}) {}

export class JoinVoice extends Command.Service<JoinVoice>()("hazel/app/JoinVoice", {
	args: fields.JoinVoice,
	success: Component.Noop,
}) {}

export class ShowVoiceCall extends Command.Service<ShowVoiceCall>()("hazel/app/ShowVoiceCall", {
	args: fields.ShowVoiceCall,
	success: Component.Noop,
}) {}

/**
 * The same requests from inside a Command body, for feedback that must outlive the component that
 * ran it (a modal that closed before its write answered still toasts).
 */
export class AppRequests extends Context.Service<
	AppRequests,
	{ readonly send: (request: AppRequest) => Effect.Effect<void> }
>()("hazel/app/AppRequests") {}

/** Hands each request to `send` and answers nothing: a page never waits on the app. */
const sending =
	(send: (request: AppRequest) => void) =>
	<Args>(toRequest: (args: Args) => AppRequest) =>
	(args: Args) =>
		Effect.sync(() => {
			send(toRequest(args))
			return Component.noop
		})

/** A provider's page in the app's place: the app leaves for it, as for any other (`Leave`). */
export const leaveForProvider =
	(send: (request: AppRequest) => void): OpenProviderPage =>
	(href) =>
		Effect.sync(() => {
			send(AppRequest.Leave({ href }))
			return "Here"
		})

/**
 * Every request Command, each sent to the host as an `AppRequest`, and `ProviderPage`: the app
 * leaves for a provider's page unless the host opens it another way.
 */
export const appRequestsLayer = (
	send: (request: AppRequest) => void,
	openProviderPage: OpenProviderPage = leaveForProvider(send),
) => {
	const to = sending(send)
	return Layer.mergeAll(
		Navigate.toLayer(Effect.succeed(to(AppRequest.Navigate))),
		Reload.toLayer(Effect.succeed(to(AppRequest.Reload))),
		Leave.toLayer(Effect.succeed(to(AppRequest.Leave))),
		History.toLayer(Effect.succeed(to(AppRequest.History))),
		ShowToast.toLayer(Effect.succeed(to(AppRequest.ShowToast))),
		OpenModal.toLayer(Effect.succeed(to(AppRequest.OpenModal))),
		OpenCommandPalette.toLayer(Effect.succeed(to(AppRequest.OpenCommandPalette))),
		SignOut.toLayer(Effect.succeed(to(() => AppRequest.SignOut()))),
		CreateDm.toLayer(Effect.succeed(to(AppRequest.CreateDm))),
		SetTheme.toLayer(Effect.succeed(to(AppRequest.SetTheme))),
		SetSoundSettings.toLayer(Effect.succeed(to(AppRequest.SetSoundSettings))),
		SetKeybindings.toLayer(Effect.succeed(to(AppRequest.SetKeybindings))),
		RefreshCurrentUser.toLayer(Effect.succeed(to(AppRequest.RefreshCurrentUser))),
		CheckForUpdate.toLayer(Effect.succeed(to(() => AppRequest.CheckForUpdate()))),
		InstallUpdate.toLayer(Effect.succeed(to(() => AppRequest.InstallUpdate()))),
		JoinVoice.toLayer(Effect.succeed(to(AppRequest.JoinVoice))),
		ShowVoiceCall.toLayer(Effect.succeed(to(AppRequest.ShowVoiceCall))),
		Layer.succeed(AppRequests, { send: (request) => Effect.sync(() => send(request)) }),
		Layer.succeed(ProviderPage, { open: openProviderPage }),
	)
}

/** How a host answers each request but navigation (which `Navigator` answers); exhaustive. */
export type AppRequestHandlers = {
	readonly [Tag in Exclude<AppRequest["_tag"], "Navigate" | "History">]: (
		request: Extract<AppRequest, { readonly _tag: Tag }>,
	) => Effect.Effect<void>
}

/**
 * The app's requests on `Navigator` (`Navigate`, `History`) and the host's `handlers` for the rest:
 * a request a host has not decided on is a type error, not a silent drop.
 */
export const appRequestsOn = (handlers: AppRequestHandlers) =>
	Layer.unwrap(
		Effect.map(Effect.service(Navigator), (navigator) =>
			appRequestsLayer((request) => {
				const effect = Match.valueTags(request, {
					...handlers,
					// A navigation's toast shows with it (`ShowToast`, the host's).
					Navigate: ({ href, replace, toast }) =>
						Effect.andThen(
							replace ? navigator.replace(href) : navigator.open(href),
							toast === undefined
								? Effect.void
								: handlers.ShowToast(AppRequest.ShowToast({ toast })),
						),
					// No forward history on a stack: only back moves.
					History: ({ direction }) => (direction === "Back" ? navigator.back : Effect.void),
				})
				Effect.runFork(effect)
			}),
		),
	)
