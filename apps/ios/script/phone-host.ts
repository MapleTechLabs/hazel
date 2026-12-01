// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * What the phone app alone decides, as the services the shared screens ask for: the session, the
 * app's requests, each feature's host (`SidebarHost`, `DmsHost`, `MessageListHost`) and
 * the platform's ports. Everything else is shared (`shared-screens/src/*\/hosted.ts`, `phone/`).
 */
import { ClientData, HazelApiClientLayer } from "@hazel/client-data"
import { Clipboard } from "@hazel/client-data/platform"
import type { CurrentUser } from "@hazel/domain"
import type { ChannelId, OrganizationId } from "@hazel/schema"
import { isAppHref, Navigator } from "@hazel/shared-screens/app/navigator"
import { agentAccessLayer } from "@hazel/shared-screens/auth/pages/oauth/authorize/agent-access"
import { type AppRequestHandlers, appRequestsOn } from "@hazel/shared-screens/app/requests"
import { SidebarHost } from "@hazel/shared-screens/channel-sidebar/hosted"
import { MessageListHost } from "@hazel/shared-screens/chat/hosted"
import { FilesHost, FilesHostError } from "@hazel/shared-screens/chat/files/actions"
import { ComposerRequests, Drafts } from "@hazel/shared-screens/chat/composer/host"
import { LiveConnection, noLiveConnection } from "@hazel/shared-screens/chat/rich/live-replies"
import { DmsHost } from "@hazel/shared-screens/dms/hosted"
import { CreateOrganization } from "@hazel/shared-screens/org/components/CreateWorkspace"
import { makePhoneNavigation } from "@hazel/shared-screens/phone/navigation"
import { isPhoneModal, ShellIntent } from "@hazel/shared-screens/phone/PhoneShell"
import { makePhoneSession } from "@hazel/shared-screens/phone/session"
import { PhonePreferences } from "@hazel/shared-screens/phone/preferences"
import { Effect, Layer, Stream } from "effect"
import { ClipboardJsc, HapticsJsc, ShareJsc } from "../../../packages/client-data/src/platform/jsc/index.ts"
import { composerFilesLayer } from "./composer-files"
import { customersLayer } from "./customers"
import { avatarCropperLayer, emojiFilesLayer, imageUploadsLayer } from "./photos"
import { appShell } from "./shell"
import { notificationPreviewsLayer, soundSettingsNow, soundStore } from "./sounds"
import { themeStore } from "./theme"
import { makePhoneVoice } from "./voice"

/** The one navigation queue: the shell follows it, the host's paths (push, deep link) join it. */
export const navigation = Effect.runSync(makePhoneNavigation)

/** A visible "not yet" for what the phone does not do yet (no silent no-op): it names the feature. */
const notYet = (what: string) =>
	Effect.sync(() =>
		navigation.intend(
			ShellIntent.Toast({
				toast: { intent: "info", title: `${what} is not on iPhone yet`, description: null },
			}),
		),
	)

const toast = (title: string, intent: "info" | "error" = "info") =>
	Effect.sync(() => navigation.intend(ShellIntent.Toast({ toast: { intent, title, description: null } })))

/** What the app's requests reach beyond the shell: the voice call, on a signed-in shell. */
interface Calls {
	readonly join: (channelId: ChannelId, name: string) => Effect.Effect<void>
}

/** Onboarding has no channels, so no call to join. */
const noCalls: Calls = { join: () => notYet("Voice calling") }

const requests = (
	signOut: Effect.Effect<void>,
	refreshUser: Effect.Effect<boolean>,
	calls: Calls,
): AppRequestHandlers => ({
	ShowToast: ({ toast }) => Effect.sync(() => navigation.intend(ShellIntent.Toast({ toast }))),
	// The app starts over at `href`, with every query and sync (after joining a workspace).
	Reload: ({ href }) => Effect.sync(() => appShell().restart(href)),
	// Another page (a download, an OAuth redirect): the system opens it.
	Leave: ({ href }) => Effect.sync(() => appShell().openUrl(href)),
	// The modals the shell draws (Set status, Feedback) open over the screen; the rest are not here yet.
	OpenModal: ({ modal }) =>
		isPhoneModal(modal._tag)
			? Effect.sync(() => navigation.intend(ShellIntent.OpenModal({ modal: modal._tag })))
			: notYet(modal._tag),
	OpenCommandPalette: () => notYet("Search"),
	SignOut: () => signOut,
	CreateDm: () => notYet("Starting a conversation"),
	SetTheme: ({ preference }) => themeStore.set(preference),
	SetSoundSettings: ({ settings }) => soundStore.set(settings),
	SetKeybindings: () => notYet("Keyboard shortcuts"),
	// The toast that goes with the change (a saved profile, a new picture) shows once the user is read.
	RefreshCurrentUser: ({ toast: done }) =>
		Effect.flatMap(refreshUser, (ok) =>
			!ok
				? toast("Couldn't refresh your profile", "error")
				: done === undefined
					? Effect.void
					: Effect.sync(() => navigation.intend(ShellIntent.Toast({ toast: done }))),
		),
	// The App Store updates the app.
	CheckForUpdate: () => Effect.void,
	InstallUpdate: () => Effect.void,
	// The call runs in `./voice` (LiveKit's Swift SDK in the shell); joining the one the user is in
	// opens its full view, as the sidebar's own call row does.
	JoinVoice: ({ channelId, name }) => calls.join(channelId, name),
	ShowVoiceCall: () => Effect.sync(() => navigation.intend(ShellIntent.ShowCall())),
})

/** The app's theme and sounds, kept by the shell across launches (`./theme`, `./sounds`). */
const preferences = Layer.succeed(PhonePreferences, {
	theme: themeStore.changes,
	setTheme: themeStore.set,
	sounds: soundStore.changes,
	setSounds: soundStore.set,
})

const featureHosts = Layer.mergeAll(
	// The phone shows no create-channel hint (`hintDismissed`).
	Layer.succeed(SidebarHost, { dismissHint: Effect.void }),
	Layer.succeed(DmsHost, { compose: notYet("Starting a conversation") }),
	Layer.succeed(MessageListHost, {
		deleteMessage: () => notYet("Deleting a message"),
		createIssue: () => notYet("Creating an issue"),
		// Photos open in the lightbox; a file (or a video, until the player) opens in the system's viewer.
		openAttachment: ({ media, index, url }) => {
			// As the viewer reads them: a photo without a url is left out of the list and its index.
			const photos = (media ?? []).filter((each) => each.kind === "image" && (each.url ?? "") !== "")
			const at = photos.findIndex((each) => each === media?.[index])
			return at >= 0
				? Effect.sync(() => navigation.intend(ShellIntent.ShowMedia({ items: photos, index: at })))
				: url === ""
					? Effect.void
					: Effect.sync(() => appShell().openUrl(url))
		},
		retry: () => notYet("Retrying a message"),
		jumpToReply: () => notYet("Jumping to a reply"),
	}),
	Layer.succeed(LiveConnection, noLiveConnection),
	// The Files and Media screens: a file opens in the system's viewer (which saves and shares it);
	// an image's address copies as text; the phone is always the narrowest breakpoint.
	Layer.effect(
		FilesHost,
		Effect.map(Effect.service(Clipboard), (clipboard) =>
			FilesHost.of({
				download: (url) => Effect.sync(() => appShell().openUrl(url)),
				open: (url) => Effect.sync(() => appShell().openUrl(url)),
				copyImage: () => Effect.fail(new FilesHostError({ reason: "unavailable" })),
				copyText: (text) =>
					clipboard
						.write(text)
						.pipe(
							Effect.catchTag("ClipboardError", ({ reason }) =>
								Effect.fail(new FilesHostError({ reason })),
							),
						),
				breakpoint: Stream.make("base"),
			}),
		),
	),
)

export interface PhoneContext {
	readonly me: CurrentUser.Schema
	readonly organizationId: OrganizationId
}

/**
 * Every service the phone's screens need beyond the data platform (`PlatformJsc`, `ClientData`),
 * and the session's background work (`prefetch`), which the caller runs for as long as the shell
 * lives: a fiber forked while the layer builds would end with `Renderer.mount`, not with the shell.
 */
export const makePhoneHost = (context: PhoneContext, signOut: Effect.Effect<void>) =>
	Effect.flatMap(Effect.service(ClientData), (data) =>
		Effect.all([
			makePhoneSession(context.me, context.organizationId),
			makePhoneVoice({
				intend: navigation.intend,
				cueVolume: () => {
					const sounds = soundSettingsNow()
					return sounds.enabled ? sounds.volume : 0
				},
				channelOf: (channelId) => {
					const { channelCollection, organizationCollection } = data.collections
					const channel = channelCollection.state.get(channelId)
					if (channel === undefined) return undefined
					const organization = organizationCollection.state.get(channel.organizationId)
					return { type: channel.type, name: channel.name, organizationName: organization?.name }
				},
			}),
		]).pipe(
			Effect.map(([session, voice]) => ({
				prefetch: session.prefetch,
				setUser: session.setUser,
				layer: Layer.mergeAll(
					// The call: the shell's bar and view (`PhoneCall`), the headers' "In call" (`VoicePresence`).
					voice.layer,
					session.layer,
					// The system photo picker and Files, a 512px avatar crop, and the presigned upload.
					imageUploadsLayer,
					emojiFilesLayer,
					avatarCropperLayer,
					notificationPreviewsLayer,
					preferences,
					// The Customers queues' keys (none on a phone) and the list's CSV export (the share sheet).
					customersLayer,
					// OAuth consent (an agent asking for access): the same API layer as the web's.
					agentAccessLayer.pipe(Layer.provide(HazelApiClientLayer)),
					appRequestsOn(requests(signOut, session.refreshUser, voice)),
					featureHosts,
					ComposerRequests.layer,
					// The workspace list's create form (a user whose last workspace is gone).
					CreateOrganization.layer,
					Drafts.layer,
					// Attach: Photos or Files, uploaded from disk with progress.
					composerFilesLayer,
				).pipe(
					// The API client, the clipboard, haptics and the share sheet, for the services above and the pages.
					Layer.provideMerge(
						Layer.mergeAll(HazelApiClientLayer, ClipboardJsc, HapticsJsc, ShareJsc),
					),
					Layer.provideMerge(navigation.layer((url) => Effect.sync(() => appShell().openUrl(url)))),
				),
			})),
		),
	)

/**
 * The services an account with no workspace needs (`PhoneOnboarding`): the app's requests, the
 * theme, the API (the import step's migration wizard) and the create-workspace form. Its in-app
 * navigation (each step's URL) goes nowhere: the flow keeps its step in its Model. Finishing
 * onboarding, or creating a workspace, reloads the app (`Reload`), which then finds the workspace.
 */
export const onboardingHostLayer = (signOut: Effect.Effect<void>) =>
	Layer.mergeAll(
		appRequestsOn(requests(signOut, Effect.succeed(true), noCalls)),
		preferences,
		CreateOrganization.layer,
		HazelApiClientLayer,
	).pipe(
		Layer.provideMerge(
			Layer.succeed(Navigator, {
				open: (href) => (isAppHref(href) ? Effect.void : Effect.sync(() => appShell().openUrl(href))),
				replace: (href) =>
					isAppHref(href) ? Effect.void : Effect.sync(() => appShell().openUrl(href)),
				back: Effect.void,
			}),
		),
	)
