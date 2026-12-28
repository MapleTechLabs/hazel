/**
 * Discord's REST API for tests, behind the global `fetch`: the guilds an account is in, the
 * channels of a guild. Every other URL answers 404, so no test reaches the network.
 */
import type { OrganizationId, UserId } from "@hazel/schema"
import { Effect } from "effect"
import { vi } from "vitest"
import { callObject } from "../../../../worker/objects/calls"
import { orgTarget } from "../../../../worker/objects/kinds"
import { ConnectIntegrationCall } from "../../../../worker/objects/org/integrations"
import { ObjectStubs } from "../../../../worker/objects/protocol"
import type { TestObjects } from "../../../../worker/objects/testing"

/** A guild as `GET /users/@me/guilds` lists it. */
export interface AccountGuild {
	readonly id: string
	readonly name: string
	readonly owner: boolean
	/** The account's permissions in the guild, a decimal bit set. */
	readonly permissions: string
}

export const ownedGuild = (id: string): AccountGuild => ({
	id,
	name: `Guild ${id}`,
	owner: true,
	permissions: "0",
})

/** The guilds of each access token's account; an unknown token is refused. */
const accounts = new Map<string, ReadonlyArray<AccountGuild>>()
/** The requests Discord got, as their path. */
export const discordRequests: Array<string> = []
/** The message of a failed answer: Discord's own words. */
export const REFUSAL_TEXT = "said by Discord"
/**
 * What the next requests for an account's guilds do instead: a status, no answer at all, an answer
 * that is no list, or nothing until the caller is gone.
 */
export const guildListFailures: Array<number | "offline" | "unreadable" | "pending"> = []

export const stubDiscordApi = () =>
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)
		const path = request.url.replace("https://discord.com/api/v10", "")
		discordRequests.push(path)
		if (path === "/users/@me/guilds") {
			const failure = guildListFailures.shift()
			if (failure === "offline") throw new TypeError("fetch failed")
			if (failure === "unreadable") return new Response(REFUSAL_TEXT)
			if (failure === "pending") return Effect.runPromise(Effect.never)
			if (failure !== undefined) {
				return Response.json({ message: REFUSAL_TEXT, code: 50035 }, { status: failure })
			}
			const guilds = accounts.get(request.headers.get("authorization")?.replace("Bearer ", "") ?? "")
			return guilds === undefined
				? Response.json({ message: "401: Unauthorized" }, { status: 401 })
				: Response.json(guilds)
		}
		const guildId = /^\/guilds\/(\d+)\/channels$/.exec(path)?.[1]
		return guildId === undefined
			? Response.json({ message: `no such page: ${request.url}` }, { status: 404 })
			: Response.json([{ id: `${guildId}9`, guild_id: guildId, name: "general", type: 0 }])
	})

/** Connects the organization to the Discord account that is in `guilds`. */
export const connectDiscordAccount = (
	objects: TestObjects,
	organizationId: OrganizationId,
	connectedBy: UserId,
	guilds: ReadonlyArray<AccountGuild>,
) =>
	Effect.gen(function* () {
		const accessToken = crypto.randomUUID()
		accounts.set(accessToken, guilds)
		yield* callObject(ConnectIntegrationCall, orgTarget(organizationId), {
			provider: "discord",
			userId: null,
			connectedBy,
			externalAccountId: "900000000000000001",
			externalAccountName: "Olive",
			settings: null,
			metadata: null,
			tokens: { accessToken, refreshToken: null, expiresAt: null, scope: "identify guilds bot" },
		})
	}).pipe(Effect.provideService(ObjectStubs, objects.stubs))
