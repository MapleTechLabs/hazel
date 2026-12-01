// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The channel page (`@hazel/shared-screens/chat/pages/channel/ChannelPage`) with the browser's
 * Layers: the app's data, the shortcuts and typing (`channel-page-host.ts`), the composer's files,
 * drafts and bot commands (`composer.ts`), the pickers, the live replies' sockets, the files' host,
 * the clipboard and navigation. Loaded as its own chunk (`native-pages.ts` imports it lazily).
 */
import { Component } from "@effect/ui"
import { ClientData } from "@hazel/client-data"
import { UiServicesWeb } from "@hazel/client-data/web/ui-services"
import { ChannelPage } from "@hazel/shared-screens/chat/pages/channel/ChannelPage"
import { channelPageHubsLayer } from "@hazel/shared-screens/chat/pages/channel/host"
import { LiveConnection } from "@hazel/shared-screens/chat/rich/live-replies"
import { Layer } from "effect"
import { clientData } from "~/db/client"
// The list's HTML renders draw through this web extension.
import "../chat/html-render-extension"
import { liveConnection } from "../chat/live-state"
import { voicePresenceWeb } from "../voice/presence"
import { channelPageHostWeb } from "./channel-page-host"
import { composerWebLayer } from "./composer"
import { filesHostLayer } from "./files-host"
import { navigatorWeb } from "./navigator"
import { pickersWebLayer } from "./pickers"

/** The page's browser Layers; the call's chat (`voice/call-chat-panel.ts`) runs on them too. */
export const channelPageWebLayer = Layer.mergeAll(
	channelPageHubsLayer,
	channelPageHostWeb,
	composerWebLayer,
	pickersWebLayer,
	filesHostLayer,
	UiServicesWeb,
	navigatorWeb,
	// The header marks the call the user is in (`voice/VoiceCall.ts` reports it).
	voicePresenceWeb,
	Layer.succeed(ClientData, clientData),
	Layer.succeed(LiveConnection, liveConnection),
)

export const WebChannelPage = Component.provide(ChannelPage, channelPageWebLayer)
