/** The Discord servers an organization can sync: those its connected Discord account manages. */
import { Discord } from "@hazel/integrations"
import { Effect } from "effect"

/** How long Discord has to answer, asking again when it is busy included. */
const ANSWER_TIMEOUT = "10 seconds"

/** Discord refuses the account's token: the organization has to connect Discord again. */
export const isTokenRefused = (error: { readonly _tag: string; readonly status?: number | undefined }) =>
	error._tag === "DiscordApiError" && error.status === 401

/** Discord did not answer a request, or not now: the same one can succeed later. */
export const isUnavailable = (error: { readonly _tag: string; readonly status?: number | undefined }) =>
	error._tag !== "DiscordApiError" ||
	error.status === undefined ||
	error.status === 429 ||
	error.status >= 500

/** The servers the account behind `accessToken` manages, as Discord lists them now. */
export const managedGuilds = Effect.fn("Discord.managedGuilds")(function* (accessToken: string) {
	const api = yield* Discord.DiscordApiClient
	const guilds = yield* api.listGuilds(accessToken).pipe(Effect.timeout(ANSWER_TIMEOUT))
	return guilds.filter((guild) => guild.canManage)
})
