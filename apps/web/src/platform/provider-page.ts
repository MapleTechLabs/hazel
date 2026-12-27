/**
 * Where a provider's page opens (`ProviderPage`): the desktop app hands it to the system's browser,
 * where the person is signed in to Hazel, and stays where it is; the web app leaves for it.
 */
import type { OpenProviderPage } from "@hazel/shared-screens/app/provider-page"
import { Effect } from "effect"
import { getTauriOpener, isTauri } from "./tauri"

const LOCAL_HOSTS: ReadonlyArray<string> = ["localhost", "127.0.0.1", "[::1]"]

/** The address the system's browser may open: https, or http on this machine for local use. */
const browserAddress = (href: string): string | null => {
	if (!URL.canParse(href)) return null
	const url = new URL(href)
	const isAllowed =
		url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname))
	return isAllowed ? url.href : null
}

const openInSystemBrowser: OpenProviderPage = (href) =>
	Effect.gen(function* () {
		const address = browserAddress(href)
		const opener = getTauriOpener()
		if (address === null || opener === undefined) return "Failed" as const
		yield* Effect.tryPromise(() => opener.openUrl(address))
		return "Browser" as const
	}).pipe(
		Effect.catchTag("UnknownError", () =>
			Effect.logWarning("[provider-page] the system browser did not open").pipe(
				Effect.as("Failed" as const),
			),
		),
	)

/** The app's `ProviderPage`; `leave` is the web's way, in the app's place. */
export const openProviderPageWith =
	(leave: OpenProviderPage): OpenProviderPage =>
	(href) =>
		isTauri() ? openInSystemBrowser(href) : leave(href)
