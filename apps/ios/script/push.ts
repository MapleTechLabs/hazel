/**
 * The native script's side of push notifications. The shell owns the device's registration
 * (`PushCenter`, `Shared/PushNotifications.swift`): the script only says who signed in and when they
 * sign out, so a push's actions never act as a user who left.
 */
import { Effect } from "effect"
import { appShell } from "./shell"

/** How long sign-out waits for the API to forget the device before going on without it. */
const FORGET_TIMEOUT = "4 seconds"

/** `userId` is signed in on the shell's install: the shell registers this device for them. */
export const pushSignedIn = (userId: string): Effect.Effect<void> =>
	Effect.sync(() => {
		const shell = appShell()
		shell.push?.signedIn(shell.server.api, userId)
	})

/**
 * Signing out: the shell forgets the device on the API (with the session still in the keychain)
 * and forgets the account; resolves once it has, or after `FORGET_TIMEOUT`.
 */
export const pushSignOut: Effect.Effect<void> = Effect.suspend(() => {
	const push = appShell().push
	if (push === undefined) return Effect.void
	return Effect.callback<void>((resume) => {
		push.signOut(() => resume(Effect.void))
	}).pipe(Effect.timeout(FORGET_TIMEOUT), Effect.ignore)
})
