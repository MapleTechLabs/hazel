/**
 * The Discord servers that the org's connected account manages, as Discord confirmed them
 * (`_object_meta`, `discordServers`), and one count of the channel links to servers that are not
 * among them yet. The count changes no link, connection or message.
 *
 * Once per organization object with such links: hours after a wake for its normal work, each object
 * at a time of its own (`SPREAD_MS`), it asks Discord for the account's servers. It asks once: no
 * answer, a refusal or a stop on the way ends the count without one. A login that has to be renewed
 * first is left as it is, and counted as such. The result is one span of totals
 * (`OrgObject.discordServerCheck`) in a trace of its own, naming no organization, server or channel.
 *
 * `discord.links` are the links of live channels, threads aside, and the sum of all the others:
 * - `links_connection_inactive`: the sync connection is not active, whatever else is true of it;
 * - `links_paused`: of the rest, the link itself is paused;
 * - `links_confirmed`: of the rest (what syncs now), to a recorded server;
 * - the remainder, in the one total that says why: `links_unconfirmed` (Discord does not list the
 *   server), `links_not_connected` (no active Discord account), `links_login_expired`,
 *   `links_no_answer`.
 * Discord is asked only when there is such a remainder.
 *
 * Statements are exported as text: compare a plain column with a value, which is bound.
 */
import { IntegrationConnectionRepo } from "@hazel/backend-core"
import { Database, SQLite, schema } from "@hazel/db"
import type { ChatSyncConnection } from "@hazel/domain/models"
import { Clock, Effect, Option, Predicate, Random, Schema } from "effect"
import { managedGuildsNow } from "../../../services/chat-sync/providers/discord/guilds"
import { IntegrationTokenService } from "../../../services/integration-token-service"
import { defineCall } from "../calls"
import { readObjectMeta, writeObjectMeta } from "../meta"
import { requireOrganizationId } from "./integrations"

type ServerId = ChatSyncConnection.Type["externalWorkspaceId"]

const SERVERS = "discordServers"
const CHECK = "discordServerCheck"
/** The objects' requests are spread over this long. */
export const SPREAD_MS = 6 * 60 * 60_000
/** A login that ends this soon would be renewed before it is used. */
const RENEWED_BEFORE_MS = 11 * 60_000

/**
 * When Discord last confirmed that the org's account manages each server (epoch ms), by its id. It
 * does not say that a connection or link to the server was saved. An unreadable record is empty.
 */
const Servers = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Finite))
const readServers = readObjectMeta(SERVERS).pipe(
	Effect.map((stored) =>
		Option.getOrElse(
			Option.flatMap(stored, Schema.decodeOption(Servers)),
			(): typeof Servers.Type => ({}),
		),
	),
)

/** Remember that Discord lists `ids` among the servers the org's account manages. */
export const recordDiscordServers = Effect.fn("OrgObject.recordDiscordServers")(function* (
	ids: ReadonlyArray<ServerId>,
) {
	const now = yield* Clock.currentTimeMillis
	const servers = { ...(yield* readServers), ...Object.fromEntries(ids.map((id) => [id, now])) }
	yield* writeObjectMeta(SERVERS, yield* Schema.encodeEffect(Servers)(servers))
})

const Check = Schema.fromJsonString(
	Schema.Union([
		/** Discord is asked at `at`. */
		Schema.Struct({ state: Schema.Literal("waiting"), at: Schema.Finite }),
		/** Written before the request: an object stopped during it does not ask again. */
		Schema.Struct({ state: Schema.Literal("asking") }),
		Schema.Struct({ state: Schema.Literal("done") }),
	]),
)
type Check = typeof Check.Type

const readCheck = readObjectMeta(CHECK).pipe(
	Effect.map(
		// Unreadable: Discord may have been asked, so it is not asked again.
		Option.map((stored) =>
			Option.getOrElse(Schema.decodeOption(Check)(stored), (): Check => ({ state: "asking" })),
		),
	),
)
const save = (check: Check) =>
	Effect.flatMap(Schema.encodeEffect(Check)(check), (value) => writeObjectMeta(CHECK, value))

/** The links by whether they sync now; a thread follows its channel's link and is not counted. */
const readLinks = Effect.gen(function* () {
	const db = yield* Database.Database
	const links = yield* db.run(
		SQLite.from(schema.chatSyncChannelLinksTable, "link")
			.innerJoin(schema.chatSyncConnectionsTable, "connection", (link, connection) =>
				connection.id.eq(link.syncConnectionId),
			)
			.innerJoin(schema.channelsTable, "channel", (link, channel) => channel.id.eq(link.hazelChannelId))
			.select(($) => ({
				server: $.connection.externalWorkspaceId,
				status: $.connection.status,
				isActive: $.isActive,
				type: $.channel.type,
			}))
			.where(($) => [
				$.connection.provider.eq("discord"),
				$.connection.deletedAt.isNull(),
				$.deletedAt.isNull(),
				$.channel.deletedAt.isNull(),
			]),
	)
	const known = yield* readServers
	const counted = links.filter(({ type }) => type !== "thread")
	const connected = counted.filter(({ status }) => status === "active")
	const syncing = connected.filter(({ isActive }) => isActive)
	return {
		total: counted.length,
		connectionInactive: counted.length - connected.length,
		paused: connected.length - syncing.length,
		syncing: syncing.length,
		/** The servers of those that sync now and are not confirmed, one entry per link. */
		open: syncing.map(({ server }) => server).filter((id) => !Object.hasOwn(known, id)),
	}
})

type Answer =
	| { readonly _tag: "Listed"; readonly managed: ReadonlyArray<ServerId> }
	| { readonly _tag: "NotConnected" | "LoginExpired" | "NoAnswer" }

const NOT_CONNECTED: Answer = { _tag: "NotConnected" }

/** The servers the org's account manages, by one request; none when its login must be renewed first. */
const askDiscord = Effect.gen(function* () {
	const organizationId = yield* requireOrganizationId
	const connections = yield* IntegrationConnectionRepo
	const connection = yield* connections.findOrgConnection(organizationId, "discord")
	if (Option.isNone(connection) || connection.value.status !== "active") return NOT_CONNECTED
	const db = yield* Database.Database
	const token = yield* db.first(
		SQLite.from(schema.integrationTokensTable)
			.select("expiresAt")
			.where(($) => [$.connectionId.eq(connection.value.id)]),
	)
	if (Option.isNone(token)) return NOT_CONNECTED
	const { expiresAt } = token.value
	const now = yield* Clock.currentTimeMillis
	if (expiresAt !== null && expiresAt.getTime() < now + RENEWED_BEFORE_MS) {
		return { _tag: "LoginExpired" } satisfies Answer
	}
	const tokens = yield* IntegrationTokenService
	const { accessToken } = yield* tokens.getValidToken(connection.value.id)
	const guilds = yield* managedGuildsNow(accessToken)
	return { _tag: "Listed", managed: guilds.map((guild) => guild.id) } satisfies Answer
}).pipe(
	Effect.catch((error) =>
		// Its kind and status only: a message may be Discord's own text.
		Effect.logWarning("Discord server check got no answer", {
			error: error._tag,
			status: Predicate.hasProperty(error, "status") ? error.status : undefined,
		}).pipe(Effect.as<Answer>({ _tag: "NoAnswer" })),
	),
)

/** Asks Discord (`ask`; otherwise it was asked without an answer, or need not be), and reports the totals. */
export const DiscordServerCheckCall = defineCall("org.discordServerCheck", "org", {
	payload: Schema.Struct({ ask: Schema.Boolean }),
	success: Schema.Struct({}),
	error: Schema.Never,
})

export const checkDiscordServers = Effect.fn("OrgObject.checkDiscordServers")(function* (payload: {
	readonly ask: boolean
}) {
	const answer: Answer = payload.ask ? yield* askDiscord : { _tag: "NoAnswer" }
	// Links are read after the answer: they may have come and gone meanwhile.
	if (answer._tag === "Listed") {
		const { open } = yield* readLinks
		const confirmed = [...new Set(open)].filter((id) => answer.managed.includes(id))
		if (confirmed.length > 0) yield* recordDiscordServers(confirmed)
	}
	const links = yield* readLinks
	const open = links.open.length
	yield* save({ state: "done" })
	yield* Effect.void.pipe(
		Effect.withSpan("OrgObject.discordServerCheck", {
			root: true,
			attributes: {
				"discord.links": links.total,
				"discord.links_connection_inactive": links.connectionInactive,
				"discord.links_paused": links.paused,
				"discord.links_confirmed": links.syncing - open,
				"discord.links_unconfirmed": answer._tag === "Listed" ? open : 0,
				"discord.links_not_connected": answer._tag === "NotConnected" ? open : 0,
				"discord.links_login_expired": answer._tag === "LoginExpired" ? open : 0,
				"discord.links_no_answer": answer._tag === "NoAnswer" ? open : 0,
			},
		}),
	)
	return {}
})

export const discordServerCheck = {
	/** For an object created now: every server it links is confirmed first. */
	skip: save({ state: "done" }),
	/** When the alarm runs the next step; none once it is done. */
	deadlines: readCheck.pipe(
		Effect.map(
			Option.match({
				onNone: () => [0],
				onSome: (check) => (check.state === "done" ? [] : [check.state === "waiting" ? check.at : 0]),
			}),
		),
		// The object's other deadlines do not depend on this one.
		Effect.catchTag("DatabaseError", () => Effect.succeed<Array<number>>([])),
	),
	/**
	 * Finds when to ask, then asks through `run`. `persisted` ends once writes are kept: that Discord
	 * is being asked is kept before it is, so an object stopped meanwhile does not ask again.
	 */
	step: <E, E2, R>(
		persisted: Effect.Effect<void, E>,
		run: (payload: { readonly ask: boolean }) => Effect.Effect<unknown, E2, R>,
	) =>
		Effect.gen(function* () {
			const check = yield* readCheck
			const now = yield* Clock.currentTimeMillis
			if (Option.isNone(check)) {
				const links = yield* readLinks
				if (links.total === 0) return yield* save({ state: "done" })
				if (links.open.length === 0) return yield* run({ ask: false })
				const at = now + (yield* Random.nextIntBetween(0, SPREAD_MS))
				return yield* save({ state: "waiting", at })
			}
			if (check.value.state === "done") return
			if (check.value.state === "asking") return yield* run({ ask: false })
			if (check.value.at > now) return
			yield* save({ state: "asking" })
			yield* persisted
			yield* run({ ask: true })
		}),
}
