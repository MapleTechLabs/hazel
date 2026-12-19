/**
 * What the native app's shell (`Hazel/AppRuntime.swift`) gives its script, on `__native.shell`:
 * the install it talks to and the way to change it.
 */
import type { ChannelId, UserId } from "@hazel/schema"

/** The install the app talks to (`ChosenServer`, else the build's own). */
export interface ShellServer {
	readonly app: string
	readonly api: string
	readonly cdn: string | null
	/** The build's own install (Hazel cloud): nothing to reset to. */
	readonly isDefault: boolean
}

/** The shell's push owner (`PushCenter`): who is signed in, and the sign-out that forgets the device. */
export interface ShellPush {
	/** `userId` signed in on `api`: the shell asks for permission and registers this device. */
	readonly signedIn: (api: string, userId: UserId) => void
	/** Signing out: the API forgets the device, then the shell its account; `done` once it has. */
	readonly signOut: (done: () => void) => void
}

/**
 * The shell's notification sounds (`NotificationSounds`, `Shared/NotificationSounds.swift`): the
 * settings it keeps (UserDefaults, read by the foreground push presentation too), and the previews.
 */
export interface ShellSounds {
	/** The stored settings, as the JSON `setSettings` was last given; `null` before the first. */
	readonly settings: () => string | null
	/** Keeps the settings (JSON of `SoundSettings`); the next incoming push plays by them. */
	readonly setSettings: (json: string) => void
	/** Plays the chosen sound once at the chosen volume (ambient: the user's music keeps playing). */
	readonly testSound: () => void
	/** Posts a local test notification; `done(true)` once shown, `done(false)` when not permitted. */
	readonly testNotification: (done: (shown: boolean) => void) => void
}

/**
 * The shell's theme (`ThemeSettings`, `Hazel/ThemeSettings.swift`): the stored preference, and the way
 * to apply one. The script resolves the tokens (`@hazel/ui/theme`); the shell only draws them.
 */
export interface ShellTheme {
	/** The preference last applied, as JSON (`ThemePreference`); `null` before the first. */
	readonly stored: () => string | null
	/**
	 * Applies and keeps a preference: its JSON, and the palette it resolves to as JSON
	 * (`{ radiusScale, colors: { role: [lr, lg, lb, la, dr, dg, db, da] } }`, sRGB 0-1).
	 */
	readonly apply: (preference: string, palette: string) => void
}

/**
 * The shell's voice calls (`VoiceBridge`, `Hazel/Voice/`): one LiveKit session at a time, each change
 * reported as JSON (`script/voice.ts` `NativeSnapshot`) on the script's thread.
 */
export interface ShellVoice {
	/**
	 * Joins a room with `voice.join`'s credentials; ends any session before it. The channel's id and
	 * title name the call in the system's call screen and Recents (CallKit).
	 */
	readonly connect: (
		url: string,
		token: string,
		channelId: string,
		name: string,
		muted: boolean,
		deafened: boolean,
		onSnapshot: (json: string) => void,
	) => void
	readonly setMuted: (muted: boolean) => void
	readonly setDeafened: (deafened: boolean) => void
	/** How loud a peer (by LiveKit identity) plays here: 0 is silent, 1 as sent. */
	readonly setPeerVolume: (identity: string, volume: number) => void
	/** The camera on or off; one that will not start says so in the next snapshot (`failure`). */
	readonly setCamera: (enabled: boolean) => void
	/** The camera to use (`front`, `back`): one that is on turns to it, one that is off opens on it. */
	readonly setCameraPosition: (position: string) => void
	/**
	 * Shares the screen or stops: starting shows the system's broadcast picker (the Broadcast
	 * extension, `Broadcast/SampleHandler.swift`), and the share is the peer's `screenTrack` once the
	 * user starts it there.
	 */
	readonly setScreenShare: (enabled: boolean) => void
	/** Plays the call through an output (`NativeSnapshot.outputs` id). */
	readonly setOutput: (id: string) => void
	/**
	 * Leaves the room; the last snapshot says `disconnected` with reason `left`. (Hung up in the
	 * system's call screen, it says `ended`.)
	 */
	readonly disconnect: () => void
	/**
	 * A call sound (`joined`, `left`, `peerJoined`, `peerLeft`, or `ring`, the in-app ring where the
	 * system cannot ring) at `volume` (0 to 1).
	 */
	readonly cue: (name: string, volume: number) => void
	/** The system rings for the app's DM calls (CallKit): false in the simulator and China mainland. */
	readonly systemRings: boolean
	readonly canOfferAnswer?: (
		channelId: ChannelId,
		startedAt: number,
		report: (allowed: boolean) => void,
	) => void
	/** The app carries the Broadcast extension, so a screen can be shared (`setScreenShare`). */
	readonly canShareScreen: boolean
}

/** The home screen widget's inbox (`WidgetInbox`, `Shared/WidgetInbox.swift`). */
export interface ShellWidget {
	/**
	 * The notifications read lately (they leave the widget), how many unread make a sound, and every
	 * notification there is once they are the server's (`null` before): the rest leave too. `takenAt`
	 * (epoch ms) is when those rows were read.
	 */
	readonly sync: (
		read: ReadonlyArray<string>,
		count: number,
		present: ReadonlyArray<string> | null,
		takenAt: number,
	) => void
	/** No session: the inbox empties and keeps no pushes until the next sync. */
	readonly signedOut: () => void
}

export interface AppShell {
	readonly server: ShellServer
	/** Keeps another install's discovery JSON, or Hazel's (`null`); the shell then starts over on it. */
	readonly setServer: (document: string | null) => void
	/** Opens a URL that is not the app's own with the system (Safari, another app). */
	readonly openUrl: (url: string) => void
	/** Starts the script over (after a sign-out: the sign-in screen); `path` opens in the new one. */
	readonly restart: (path?: string) => void
	/** Push registration (absent on a host without push, the effect-ui gallery). */
	readonly push?: ShellPush
	/** Notification sounds (absent on a host without them, the effect-ui gallery). */
	readonly sounds?: ShellSounds
	/** Hands a file the script made (`filename`, its text) to the system share sheet. */
	readonly shareFile: (filename: string, text: string) => void
	/** Voice calls (absent on a host without them, the effect-ui gallery). */
	readonly voice?: ShellVoice
	/** The app's theme (absent on a host that draws only the default, the effect-ui gallery). */
	readonly theme?: ShellTheme
	/** The home screen widget (absent on a host without one, the effect-ui gallery). */
	readonly widget?: ShellWidget
}

declare const __native: { readonly shell?: AppShell } | undefined

export const appShell = (): AppShell => {
	const shell = typeof __native === "undefined" ? undefined : __native.shell
	if (shell === undefined) throw new Error("hazel: the host installed no __native.shell")
	return shell
}

/** How an install is named on screen: its web app's host, without the `app.` prefix. */
export const serverLabel = (server: ShellServer): string => new URL(server.app).host.replace(/^app\./, "")
