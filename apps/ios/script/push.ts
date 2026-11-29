/**
 * The native script's side of push notifications. The shell owns the device's registration
 * (`PushCenter`, `Shared/PushNotifications.swift`): the script only says who signed in and when they
 * sign out, so a push's actions never act as a user who left.
 */
import type { UserId } from "@hazel/schema"
import { Effect } from "effect"
import { appShell } from "./shell"

/**
 * `userId` is signed in on the shell's install: the shell registers this device for them. Plain, not
 * an Effect: the caller does it in the same synchronous step as its sign-out check.
 */
export const registerSignedIn = (userId: UserId): void => {
	const shell = appShell()
	shell.push?.signedIn(shell.server.api, userId)
}

/**
 * Signing out: the shell forgets the device on the API (with the session still in the keychain)
 * and forgets the account; resolves once it has. There is no timeout here: ending the session
 * while a registration can still land on the API would leave the device registered to the account
 * with nothing left to unregister it, so the shell bounds the wait itself (a registration not yet
 * sent is dropped, and its requests have their own timeouts).
 */
export const pushSignOut: Effect.Effect<void> = Effect.suspend(() => {
	const push = appShell().push
	if (push === undefined) return Effect.void
	return Effect.callback<void>((resume) => {
		push.signOut(() => resume(Effect.void))
	})
})
