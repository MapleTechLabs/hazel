/**
 * The command palette's recents on the phone (`PaletteStorage`): the channels picked in it and the
 * message searches, one record each per install. A sign-out forgets both.
 */
import { KeyValue } from "@hazel/client-data/platform"
import { ChannelId } from "@hazel/schema"
import { PaletteStorage } from "@hazel/shared-screens/palette/CommandPalette"
import { RecentSearch } from "@hazel/shared-screens/palette/model"
import { Effect, Layer, Option, Schema } from "effect"
import { appShell } from "./shell"

const MAX_RECENT_CHANNELS = 8

/** A list kept as JSON under `name`; missing or unreadable, it is empty. */
const storedList = <S extends Schema.Codec<unknown, unknown>>(name: string, item: S) => {
	const Json = Schema.fromJsonString(Schema.Array(item))
	const decode = Schema.decodeUnknownOption(Json)
	const encode = Schema.encodeSync(Json)
	const key = () => `hazel.${name}.v1:${appShell().server.api}`
	return {
		read: (kv: KeyValue["Service"]) =>
			Option.getOrElse(Option.flatMap(Option.fromNullishOr(kv.get(key())), decode), () => []),
		write: (kv: KeyValue["Service"], items: ReadonlyArray<S["Type"]>) => kv.set(key(), encode(items)),
		forget: (kv: KeyValue["Service"]) => kv.remove(key()),
	}
}

const recentChannels = storedList("recentChannels", ChannelId)
const recentSearches = storedList("recentSearches", RecentSearch)

export const paletteStorageLayer = Layer.effect(
	PaletteStorage,
	Effect.map(Effect.service(KeyValue), (kv) =>
		PaletteStorage.of({
			recentChannelIds: Effect.sync(() => recentChannels.read(kv)),
			// Newest first.
			trackChannel: (channelId) =>
				Effect.sync(() => {
					const others = recentChannels.read(kv).filter((id) => id !== channelId)
					recentChannels.write(kv, [channelId, ...others].slice(0, MAX_RECENT_CHANNELS))
				}),
			recentSearches: Effect.sync(() => recentSearches.read(kv)),
			saveRecentSearches: (searches) => Effect.sync(() => recentSearches.write(kv, searches)),
		}),
	),
)

export const forgetPaletteRecents: Effect.Effect<void, never, KeyValue> = Effect.map(
	Effect.service(KeyValue),
	(kv) => {
		recentChannels.forget(kv)
		recentSearches.forget(kv)
	},
)
