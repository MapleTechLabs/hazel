/** The Discord servers an organization can sync: those its connected Discord account manages. */
import { Discord } from "@hazel/integrations"
import { Effect, Schedule } from "effect"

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

/** Discord allows about one of these requests a second per account. */
const isRateLimited = (error: { readonly _tag: string; readonly status?: number | undefined }) =>
	error._tag === "DiscordApiError" && error.status === 429

const listManaged = Effect.fnUntraced(function* (accessToken: string) {
	const api = yield* Discord.DiscordApiClient
	const guilds = yield* api.listGuilds(accessToken)
	return guilds.filter((guild) => guild.canManage)
})

/** The servers the account behind `accessToken` manages, as Discord lists them now. */
export const managedGuilds = Effect.fn("Discord.managedGuilds")(function* (accessToken: string) {
	return yield* listManaged(accessToken).pipe(
		Effect.retry({ while: isRateLimited, times: 3, schedule: Schedule.spaced("1 second") }),
		Effect.timeout(ANSWER_TIMEOUT),
	)
})

/** `managedGuilds` by one request, busy or not: nobody waits for it. */
export const managedGuildsNow = Effect.fn("Discord.managedGuildsNow")(function* (accessToken: string) {
	return yield* listManaged(accessToken).pipe(Effect.timeout(ANSWER_TIMEOUT))
})
