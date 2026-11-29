/**
 * What the native app's shell (`Hazel/AppRuntime.swift`) gives its script, on `__native.shell`:
 * the install it talks to and the way to change it.
 */
import type { UserId } from "@hazel/schema"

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
}

declare const __native: { readonly shell?: AppShell } | undefined

export const appShell = (): AppShell => {
	const shell = typeof __native === "undefined" ? undefined : __native.shell
	if (shell === undefined) throw new Error("hazel: the host installed no __native.shell")
	return shell
}

/** How an install is named on screen: its web app's host, without the `app.` prefix. */
export const serverLabel = (server: ShellServer): string => new URL(server.app).host.replace(/^app\./, "")
