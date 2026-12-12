/**
 * The command palette as one of the shell's children (`shared-screens/src/palette`): the app's pages
 * it jumps to, where its recents live on the web, and its Layers. The shell opens it (keys, the tab
 * bar, pages' requests) and stops drawing it when it asks to close.
 */
import { Component } from "@effect/ui"
import { ClientData } from "@hazel/client-data"
import { CommandPalette, PaletteStorage } from "@hazel/shared-screens/palette/CommandPalette"
import { type PaletteDestination, RecentSearch } from "@hazel/shared-screens/palette/model"
import { ChannelId } from "@hazel/schema"
import type { IconName } from "@hazel/ui/vocabulary/index"
import { Clock, Effect, Layer, Option, Schema } from "effect"
import * as KeyValueStore from "effect/persistence/KeyValueStore"
import { clientData } from "~/db/client"
import { localStorageLayer } from "~/lib/platform-storage/web-storage"
import type { Platform } from "~/lib/keybindings/key-combo"
import { readStored, writeStored } from "../data/storage"
import { comboLabel as hotkeyLabel } from "~/lib/keybindings/key-combo"
import {
	availableDestinations,
	DESTINATION_GROUPS,
	type DestinationId,
	destinationHref,
} from "../shell/destinations"

/** The pages of this build in `orgSlug`, by palette group; the pinned group shows before typing. */
export const paletteDestinations = (orgSlug: string): ReadonlyArray<PaletteDestination> =>
	DESTINATION_GROUPS.flatMap((group) =>
		availableDestinations(group.ids).map((page) => ({
			id: page.id,
			label: page.label,
			group: group.title,
			keywords: [page.sidebarLabel ?? "", page.keywords ?? ""].join(" ").trim(),
			icon: page.icon,
			href: destinationHref(page.id, orgSlug),
			pinned: group.isPinned === true,
		})),
	)

/** Today's key hints: the actions' default keys, and the AI panel's as the user bound it. */
export const paletteShortcuts = (aiPanelKey: string | null, platform: Platform) => ({
	search: hotkeyLabel("Mod+Shift+F", platform),
	createChannel: hotkeyLabel("Mod+Alt+N", platform),
	createDm: hotkeyLabel("Mod+Alt+D", platform),
	invite: hotkeyLabel("Mod+Alt+I", platform),
	aiPanel: aiPanelKey === null ? null : hotkeyLabel(aiPanelKey, platform),
})

// RECENTS (the keys and encodings today's palette used, so saved recents still load)

const RECENT_CHANNELS_KEY = "recentChannels"
const MAX_RECENT_CHANNELS = 8
const RecentChannels = Schema.Array(Schema.Struct({ channelId: Schema.String, visitedAt: Schema.Finite }))
const decodeChannelId = Schema.decodeUnknownOption(ChannelId)

/** `recentChannels` lives in the page's local storage on every host, where earlier builds kept it. */
const recentChannelsStore = <A, E>(
	use: (store: KeyValueStore.SchemaStore<typeof RecentChannels>) => Effect.Effect<A, E>,
) =>
	KeyValueStore.KeyValueStore.use((store) => use(KeyValueStore.toSchemaStore(store, RecentChannels))).pipe(
		Effect.provide(localStorageLayer),
	)

/** The stored `recentChannels`, empty when missing or unreadable. */
const readRecentChannels = recentChannelsStore((store) => store.get(RECENT_CHANNELS_KEY)).pipe(
	Effect.map(Option.getOrElse(() => [])),
	Effect.catchTags({
		KeyValueStoreError: () => Effect.succeed([]),
		SchemaError: () => Effect.succeed([]),
	}),
)

const RECENT_SEARCHES_KEY = "recentSearches"
const RecentSearches = Schema.Array(RecentSearch)

const paletteStorage = Layer.succeed(PaletteStorage, {
	recentChannelIds: readRecentChannels.pipe(
		Effect.map((channels) =>
			channels.flatMap((entry) =>
				Option.match(decodeChannelId(entry.channelId), { onNone: () => [], onSome: (id) => [id] }),
			),
		),
	),
	// Newest first, at most eight. Best effort: a full or blocked store only loses the list.
	trackChannel: (channelId) =>
		Effect.zipWith(readRecentChannels, Clock.currentTimeMillis, (channels, visitedAt) =>
			[{ channelId, visitedAt }, ...channels.filter((entry) => entry.channelId !== channelId)].slice(
				0,
				MAX_RECENT_CHANNELS,
			),
		).pipe(
			Effect.flatMap((channels) =>
				recentChannelsStore((store) => store.set(RECENT_CHANNELS_KEY, channels)),
			),
			Effect.catchTags({ KeyValueStoreError: () => Effect.void, SchemaError: () => Effect.void }),
		),
	recentSearches: readStored(RECENT_SEARCHES_KEY, RecentSearches).pipe(
		Effect.map((stored) => Option.getOrElse(stored, () => [])),
	),
	// Best effort: an unsaved recent search is only missing next time.
	saveRecentSearches: (searches) =>
		writeStored(RECENT_SEARCHES_KEY, RecentSearches, searches).pipe(
			Effect.catchTag("StorageWriteError", () => Effect.void),
		),
})

/** The palette on the app's data instance and the web's storage; RPC and requests come from the shell. */
export const ShellCommandPalette = Component.provide(
	CommandPalette,
	Layer.mergeAll(Layer.succeed(ClientData, clientData), paletteStorage),
)
