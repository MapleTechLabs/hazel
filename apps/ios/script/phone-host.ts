/**
 * What the phone app alone decides, as the services the shared screens ask for: the session, the
 * app's requests, each feature's host (`SidebarHost`, `DmsHost`, `ChannelPageHost`) and
 * the platform's ports. Everything else is shared (`shared-screens/src/*\/hosted.ts`, `phone/`).
 */
import { MessageId, type UserId } from "@hazel/schema"
import { ClientData, HazelApiClientLayer } from "@hazel/client-data"
import { Clipboard } from "@hazel/client-data/platform"
import { type CurrentSession, signedOutSessionLayer } from "@hazel/shared-screens/app/current-session"
import { ScreenInFront } from "@hazel/shared-screens/app/in-front"
import type { Navigator } from "@hazel/shared-screens/app/navigator"
import { agentAccessLayer } from "@hazel/shared-screens/auth/pages/oauth/authorize/agent-access"
import { type AppRequestHandlers, appRequestsOn } from "@hazel/shared-screens/app/requests"
import { SidebarHost } from "@hazel/shared-screens/channel-sidebar/hosted"
import { botCommandsLayer } from "@hazel/shared-screens/chat/composer/bot-commands"
import { ChannelPageHost, channelPageHubsLayer } from "@hazel/shared-screens/chat/pages/channel/host"
import { klipyGifsLayer } from "@hazel/shared-screens/chat/pickers/klipy"
import { FilesHost, FilesHostError } from "@hazel/shared-screens/chat/files/actions"
import { Drafts } from "@hazel/shared-screens/chat/composer/host"
import { LiveConnection, noLiveConnection } from "@hazel/shared-screens/chat/rich/live-replies"
import { DmsHost } from "@hazel/shared-screens/dms/hosted"
import { CreateOrganization } from "@hazel/shared-screens/org/components/CreateWorkspace"
import { makePhoneNavigation } from "@hazel/shared-screens/phone/navigation"
import { isPhoneModal, ShellIntent } from "@hazel/shared-screens/phone/PhoneShell"
import { DesktopApp } from "@hazel/shared-screens/my-settings/platform"
import { ReadRootRemembered, RedirectFromRoot } from "@hazel/shared-screens/org/pages/RootPage"
import { PhonePreferences } from "@hazel/shared-screens/phone/preferences"
import type { SwitchOrganization } from "@hazel/shared-screens/shell/Chrome"
import { voiceCallLayer } from "@hazel/shared-screens/voice/call-commands"
import type { CallRequest } from "@hazel/shared-screens/voice/host"
import { callChatCommandsLayer } from "@hazel/shared-screens/voice/stage-message"
import { Effect, Layer, Queue, Stream, Schema as WireSchema } from "effect"
import { authFlowsJsc } from "./auth"
import {
	ClipboardJsc,
	DigestJsc,
	HapticsJsc,
	ShareJsc,
} from "../../../packages/client-data/src/platform/jsc/index.ts"
import { composerFilesLayer } from "./composer-files"
import { customersLayer } from "./customers"
import { paletteStorageLayer } from "./palette"
import { avatarCropperLayer, emojiFilesLayer, imageUploadsLayer } from "./photos"
import { appShell } from "./shell"
import { notificationPreviewsLayer, soundStore } from "./sounds"
import { themeStore } from "./theme"
import { callRequests, phoneCallLayer } from "./voice"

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

/** A call request, for the call the signed-in shell runs (`./voice`); one asked for before it waits. */
const toCall = (request: CallRequest) => Effect.sync(() => void Queue.offerUnsafe(callRequests, request))

/** A modal's name for a person: `DeleteMessage` reads "Delete message". */
const modalLabelOf = (tag: string) =>
	tag.replace(
		/([a-z0-9])([A-Z])/g,
		(_, before: string, letter: string) => `${before} ${letter.toLowerCase()}`,
	)

const requests = (signOut: Effect.Effect<void>, refreshUser: Effect.Effect<boolean>): AppRequestHandlers => ({
	ShowToast: ({ toast }) => Effect.sync(() => navigation.intend(ShellIntent.Toast({ toast }))),
	// The app starts over at `href`, with every query and sync (after joining a workspace).
	Reload: ({ href }) => Effect.sync(() => appShell().restart(href)),
	// Another page (a download, an OAuth redirect): the system opens it.
	Leave: ({ href }) => Effect.sync(() => appShell().openUrl(href)),
	OpenModal: ({ modal }) => {
		if (modal._tag === "CreateDm") return Effect.sync(() => navigation.intend(ShellIntent.Compose({})))
		if (modal._tag === "CustomerRawData" && typeof modal.json === "string") {
			const intent = ShellIntent.CustomerRawData({ json: modal.json })
			return Effect.sync(() => navigation.intend(intent))
		}
		if (modal._tag === "DeleteMessage" && WireSchema.is(MessageId)(modal.messageId)) {
			const intent = ShellIntent.DeleteMessage({ messageId: modal.messageId })
			return Effect.sync(() => navigation.intend(intent))
		}
		return isPhoneModal(modal._tag)
			? Effect.sync(() => navigation.intend(ShellIntent.OpenModal({ modal: modal._tag })))
			: notYet(modalLabelOf(modal._tag))
	},
	OpenCommandPalette: ({ page }) => Effect.sync(() => navigation.intend(ShellIntent.OpenPalette({ page }))),
	SignOut: () => signOut,
	CreateDm: ({ userId }) => Effect.sync(() => navigation.intend(ShellIntent.Compose({ userId }))),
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
	// The shared call (`VoiceCall`, around the shell) takes them, on LiveKit's Swift SDK (`./voice`).
	JoinVoice: ({ channelId, name }) => toCall({ _tag: "JoinVoice", channelId, name }),
	ShowVoiceCall: ({ channelId }) => toCall({ _tag: "ShowVoiceCall", channelId }),
})

/** The app's theme and sounds, kept by the shell across launches (`./theme`, `./sounds`). */
const preferences = Layer.succeed(PhonePreferences, {
	theme: themeStore.changes,
	setTheme: themeStore.set,
	sounds: soundStore.changes,
	setSounds: soundStore.set,
})

/**
 * `/` (`RootPage`): the phone remembers no return path, and enters a workspace at its channel list.
 * The shell opens `/` as the Home tab itself; this is the page for a host that routes it.
 */
const rootPageLayer = Layer.mergeAll(
	ReadRootRemembered.layerWith(Effect.succeed({ returnTo: null, lastOrganizationId: null })),
	RedirectFromRoot.layerOn({ layout: Effect.succeed("stacked"), forgetReturnTo: Effect.void }),
)

/** The native app has no desktop app's launch at login; its version is the App Store's to say. */
const desktopAppLayer = Layer.succeed(DesktopApp, {
	isAutostartEnabled: Effect.succeed(false),
	setAutostart: () => Effect.void,
	version: Effect.succeed(null),
})

declare const __native: {
	readonly clipboard: { readonly writeImage?: (url: string, done: (ok: boolean) => void) => void }
}
const featureHosts = Layer.mergeAll(
	rootPageLayer,
	desktopAppLayer,
	// The phone shows no create-channel hint (`hintDismissed`).
	Layer.succeed(SidebarHost, { dismissHint: Effect.void }),
	Layer.succeed(DmsHost, { compose: Effect.sync(() => navigation.intend(ShellIntent.Compose({}))) }),
	// The channel page: a touch screen's (no shortcuts), its hubs, the composer's bot commands and GIFs.
	ChannelPageHost.touch,
	// The screen in front, set by the shell: a covered channel page clears no unread.
	ScreenInFront.layer,
	// A thread's id (`threadChannelIdOf`): SHA-256 on CryptoKit, as JavaScriptCore has no WebCrypto.
	DigestJsc,
	channelPageHubsLayer,
	botCommandsLayer,
	klipyGifsLayer,
	Layer.succeed(LiveConnection, noLiveConnection),
	// The Files and Media screens: a file opens in the system's viewer (which saves and shares it);
	// an image's address copies as text; the phone is always the narrowest breakpoint.
	Layer.effect(
		FilesHost,
		Effect.map(Effect.service(Clipboard), (clipboard) =>
			FilesHost.of({
				download: (url) =>
					Effect.sync(() => {
						appShell().openUrl(url)
						return "handedOff" as const
					}),
				open: (url) => Effect.sync(() => appShell().openUrl(url)),
				copyImage: (url) =>
					Effect.callback<void, FilesHostError>((resume) => {
						const write = __native.clipboard.writeImage
						if (!write) return resume(Effect.fail(new FilesHostError({ reason: "unavailable" })))
						write(url, (ok) =>
							resume(ok ? Effect.void : Effect.fail(new FilesHostError({ reason: "denied" }))),
						)
					}),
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

/** The session the shell follows (`app/current-session`), and how the user is asked for again. */
export interface PhoneSession {
	/** Whose session it is; nobody's while signed out. */
	readonly userId: UserId | null
	readonly layer: Layer.Layer<CurrentSession | SwitchOrganization, never, Navigator>
	readonly refreshUser: Effect.Effect<boolean>
}

/** Nobody signed in: the shell stands on the sign-in page (`app/gate`). */
export const signedOutSession: PhoneSession = {
	userId: null,
	layer: signedOutSessionLayer,
	refreshUser: Effect.succeed(false),
}

/**
 * Every service the phone's screens need beyond the data platform (`PlatformJsc`, `ClientData`), on
 * `session`, signed in or not: the shell and its pages are the same either way, the gate decides.
 * Signing in (the sign-in page's browser sheet) starts the script over, signed in.
 */
export const makePhoneHost = (session: PhoneSession, signOut: Effect.Effect<void>) =>
	Effect.map(Effect.service(ClientData), (data) =>
		Layer.mergeAll(
			// The call (`VoiceCall`, around the shell) on LiveKit's Swift SDK and the phone, its full
			// view's chat, and the headers' "In call" (`VoicePresence`).
			Layer.mergeAll(voiceCallLayer, callChatCommandsLayer).pipe(
				Layer.provideMerge(
					phoneCallLayer({
						channelOf: (channelId) => {
							const { channelCollection, organizationCollection } = data.collections
							const channel = channelCollection.state.get(channelId)
							if (channel === undefined) return undefined
							const organization = organizationCollection.state.get(channel.organizationId)
							return {
								type: channel.type,
								name: channel.name,
								organizationName: organization?.name,
							}
						},
					}),
				),
			),
			session.layer,
			// The system photo picker and Files, a 512px avatar crop, and the presigned upload.
			imageUploadsLayer,
			emojiFilesLayer,
			avatarCropperLayer,
			notificationPreviewsLayer,
			preferences,
			// Search and the command palette: the channels and searches used lately.
			paletteStorageLayer(session.userId),
			// The Customers queues' keys (none on a phone) and the list's CSV export (the share sheet).
			customersLayer,
			// OAuth consent (an agent asking for access): the same API layer as the web's.
			agentAccessLayer.pipe(Layer.provide(HazelApiClientLayer)),
			appRequestsOn(requests(signOut, session.refreshUser)),
			featureHosts,
			// The workspace list's create form (a user whose last workspace is gone).
			CreateOrganization.layer,
			// The sign-in page's browser sheet; signed in, the script starts over on the session.
			authFlowsJsc(appShell().server, (returnTo) =>
				Effect.sync(() => appShell().restart(returnTo ?? undefined)),
			),
			Drafts.layer,
			// Attach: Photos or Files, uploaded from disk with progress.
			composerFilesLayer,
		).pipe(
			// The API client, the clipboard, haptics and the share sheet, for the services above and the pages.
			Layer.provideMerge(Layer.mergeAll(HazelApiClientLayer, ClipboardJsc, HapticsJsc, ShareJsc)),
			Layer.provideMerge(navigation.layer((url) => Effect.sync(() => appShell().openUrl(url)))),
		),
	)
