/**
 * The command palette's recents on the phone (`PaletteStorage`): the channels picked in it and the
 * message searches, one record each per install, with whose they are. A sign-out forgets both.
 */
import { KeyValue } from "@hazel/client-data/platform"
import { ChannelId, UserId } from "@hazel/schema"
import { PaletteStorage } from "@hazel/shared-screens/palette/CommandPalette"
import { RecentSearch } from "@hazel/shared-screens/palette/model"
import { Effect, Layer, Option, Schema } from "effect"
import { appShell } from "./shell"

const MAX_RECENT_CHANNELS = 8

/** A user's list kept as JSON under `name`; missing, unreadable or another user's, it is empty. */
const storedList = <S extends Schema.Codec<unknown, unknown>>(name: string, item: S) => {
	const Json = Schema.fromJsonString(Schema.Struct({ userId: UserId, items: Schema.Array(item) }))
	const decode = Schema.decodeUnknownOption(Json)
	const encode = Schema.encodeSync(Json)
	const key = () => `hazel.${name}.v1:${appShell().server.api}`
	return {
		read: (kv: KeyValue["Service"], userId: UserId): ReadonlyArray<S["Type"]> =>
			Option.fromNullishOr(kv.get(key())).pipe(
				Option.flatMap(decode),
				Option.filter((kept) => kept.userId === userId),
				Option.match({ onNone: () => [], onSome: (kept) => kept.items }),
			),
		write: (kv: KeyValue["Service"], userId: UserId, items: ReadonlyArray<S["Type"]>) =>
			kv.set(key(), encode({ userId, items })),
		forget: (kv: KeyValue["Service"]) => kv.remove(key()),
	}
}

const recentChannels = storedList("recentChannels", ChannelId)
const recentSearches = storedList("recentSearches", RecentSearch)

/** The recents of `userId`; signed out there is no palette, so nothing is kept. */
export const paletteStorageLayer = (userId: UserId | null) =>
	Layer.effect(
		PaletteStorage,
		Effect.map(Effect.service(KeyValue), (kv) => {
			if (userId === null)
				return PaletteStorage.of({
					recentChannelIds: Effect.succeed([]),
					trackChannel: () => Effect.void,
					recentSearches: Effect.succeed([]),
					saveRecentSearches: () => Effect.void,
				})
			return PaletteStorage.of({
				recentChannelIds: Effect.sync(() => recentChannels.read(kv, userId)),
				// Newest first.
				trackChannel: (channelId) =>
					Effect.sync(() => {
						const others = recentChannels.read(kv, userId).filter((id) => id !== channelId)
						recentChannels.write(kv, userId, [channelId, ...others].slice(0, MAX_RECENT_CHANNELS))
					}),
				recentSearches: Effect.sync(() => recentSearches.read(kv, userId)),
				saveRecentSearches: (searches) =>
					Effect.sync(() => recentSearches.write(kv, userId, searches)),
			})
		}),
	)

export const forgetPaletteRecents: Effect.Effect<void, never, KeyValue> = Effect.map(
	Effect.service(KeyValue),
	(kv) => {
		recentChannels.forget(kv)
		recentSearches.forget(kv)
	},
)
