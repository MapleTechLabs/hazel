/**
 * Opening a provider's own page (an OAuth consent, an app install) to connect an account. The host
 * decides where: in the app's place, or in the system's browser while the app stays. The provider
 * sends the person back to a browser signed in to Hazel, so an app whose own window is not one
 * uses the system's.
 */
import { Context, type Effect, Schema } from "effect"
import type { FailureMessage } from "../lib/failure-message"

/** `Here`: the app is leaving for it. `Browser`: the app stays. `Failed`: it did not open. */
export const ProviderPageOpened = Schema.Literals(["Here", "Browser", "Failed"])
export type ProviderPageOpened = typeof ProviderPageOpened.Type

export type OpenProviderPage = (href: string) => Effect.Effect<ProviderPageOpened>

export class ProviderPage extends Context.Service<ProviderPage, { readonly open: OpenProviderPage }>()(
	"hazel/app/ProviderPage",
) {}

/** `Browser`, as the person reads it. */
export const CONTINUE_IN_BROWSER = {
	title: "Continue in your browser",
	description: "Come back here when you're done.",
} satisfies FailureMessage

/** `Failed`, as the person reads it. */
export const BROWSER_NOT_OPENED = {
	title: "Could not open your browser",
	description: "Please try again.",
} satisfies FailureMessage
