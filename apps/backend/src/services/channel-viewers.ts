/**
 * Authorization inside a `ChannelObject`: the channel's readers are its `channel_viewers` (the
 * `OrgObject`'s computed `channel_access`, projected by `channel.setViewers`), with the viewer's org
 * role. It is what handlers that run in the channel's object check, since that object holds no
 * `channels` or `organization_members` rows.
 *
 * Also the channel's own facts from that delivery: its organization and Connect conversation. A
 * Connect host channel's object also serves its guest mounts' ids (the api Worker routes them
 * here), so a guest's write names its own mounted channel.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { CurrentUser } from "@hazel/domain"
import { type ApiScope, CurrentBotScopes, PermissionError, scopesForRole } from "@hazel/domain/scopes"
import { type ChannelId, ConnectConversationId, OrganizationId, type UserId } from "@hazel/schema"
import { Clock, Context, Effect, Layer, Option, Schema } from "effect"
import { CurrentObject } from "../lib/current-object"
import { MountChannelIdsJson } from "../worker/objects/meta"

/** `_object_meta` keys `channel.setViewers` writes (see `worker/objects/effects/channel-effects.ts`). */
const META_ORG = "organizationId"
const META_CONVERSATION = "conversationId"
const META_MOUNTS = "mountChannelIds"

/** A value this object's own outbox wrote; one that does not decode serves no mounts. */
const decodeMountChannelIds = (json: string) =>
	Schema.decodeEffect(MountChannelIdsJson)(json).pipe(
		Effect.catchTag("SchemaError", (error) =>
			Effect.logWarning("Unreadable Connect mounts in _object_meta", { error }).pipe(
				Effect.as<ReadonlyArray<ChannelId>>([]),
			),
		),
	)

/**
 * How long a reader this channel does not know waits for a grant on its way before it is refused:
 * the org answers a write that only adds access (a new channel, a member who just joined) before
 * its `channel.grantViewers` lands here, a second or more when this object was idle. A reader who
 * is not on the way is refused after it. Zero refuses at once (tests on a test clock).
 */
export const ViewerGrantWaitMs = Context.Reference<number>("@hazel/backend/ViewerGrantWaitMs", {
	defaultValue: () => 5_000,
})
const GRANT_POLL_MS = 50

export class ChannelViewers extends Context.Service<ChannelViewers>()("@hazel/backend/ChannelViewers", {
	make: Effect.gen(function* () {
		const db = yield* Database.Database

		const viewerOf = (userId: UserId) =>
			db
				.first(
					SQLite.from(schema.channelViewersTable)
						.select()
						.where(($) => [$.userId.eq(userId)])
						.limit(1),
				)
				.pipe(Effect.withSpan("ChannelViewers.viewerOf"))

		/**
		 * `viewerOf`, waiting up to `ViewerGrantWaitMs` for a grant that is on its way. Never inside a
		 * transaction: the grant it waits for is a write to this object.
		 */
		const awaitViewer = Effect.fn("ChannelViewers.awaitViewer")(function* (userId: UserId) {
			let viewer = yield* viewerOf(userId)
			const waitMs = yield* ViewerGrantWaitMs
			if (Option.isSome(viewer) || waitMs <= 0) return viewer
			const deadline = (yield* Clock.currentTimeMillis) + waitMs
			while (Option.isNone(viewer) && (yield* Clock.currentTimeMillis) < deadline) {
				yield* Effect.sleep(GRANT_POLL_MS)
				viewer = yield* viewerOf(userId)
			}
			yield* Effect.annotateCurrentSpan({ "channel.viewer_granted_late": Option.isSome(viewer) })
			return viewer
		})

		const meta = (key: string) =>
			db
				.first(
					SQLite.from(schema.objectMetaTable)
						.select("value")
						.where(($) => [$.key.eq(key)]),
				)
				.pipe(Effect.map(Option.map((row) => row.value)))

		/** The Connect guest mounts this host channel's object serves (routed here by `channel_index`). */
		const mountChannelIds = meta(META_MOUNTS).pipe(
			Effect.flatMap(
				Option.match({
					onNone: () => Effect.succeed<ReadonlyArray<ChannelId>>([]),
					onSome: decodeMountChannelIds,
				}),
			),
		)

		/** `channelId` is this object's channel, or a Connect mount of it. */
		const serves = (channelId: ChannelId) =>
			Effect.gen(function* () {
				const object = yield* Effect.serviceOption(CurrentObject)
				if (Option.isNone(object) || object.value.kind !== "channel") return false
				if (object.value.id === channelId) return true
				return (yield* mountChannelIds).includes(channelId)
			})

		/**
		 * The actor may act on `channelId` with `scope`: this is that channel's object (or its
		 * Connect host's), the actor is a viewer, and its role (or a bot's granted scopes) includes
		 * `scope`. Fails with `PermissionError`; policies turn it into `UnauthorizedError`.
		 */
		const require = Effect.fn("ChannelViewers.require")(function* (
			channelId: ChannelId,
			scope: ApiScope,
		) {
			if (!(yield* serves(channelId))) {
				return yield* new PermissionError({
					message: `Channel ${channelId} is not served by this object`,
					requiredScope: scope,
				})
			}
			const actor = yield* CurrentUser.Context
			// No grant wait here: a handler may hold a write transaction, which the grant needs. The
			// object waits for a granted reader before dispatching (`awaitGrantedReader`).
			const viewer = yield* viewerOf(actor.id)
			if (Option.isNone(viewer)) {
				return yield* new PermissionError({
					message: "You don't have access to this channel",
					requiredScope: scope,
				})
			}
			const botScopes = Option.flatten(yield* Effect.serviceOption(CurrentBotScopes))
			const role = viewer.value.role === "guest" ? "member" : viewer.value.role
			const granted = Option.isSome(botScopes) ? botScopes.value : scopesForRole(role)
			if (!granted.has(scope)) return yield* PermissionError.insufficientScope(scope)
			return viewer.value
		})

		/** The channel's organization, once its `OrgObject` delivered viewers. */
		const organizationId = meta(META_ORG).pipe(Effect.map(Option.map((id) => OrganizationId.make(id))))

		/** The Connect conversation the channel belongs to, if any. */
		const conversationId = meta(META_CONVERSATION).pipe(
			Effect.map((value) =>
				Option.getOrNull(Option.map(value, (id) => ConnectConversationId.make(id))),
			),
		)

		return { viewerOf, awaitViewer, require, serves, organizationId, conversationId } as const
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
