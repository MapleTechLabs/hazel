// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The call's chat beside the call (`VoiceStage.ts`): the channel page's thread panel on the call's
 * card's thread, with the page's own browser Layers and the hosts of its list and composer. Loaded
 * with the channel page's chunk (`call-chat.ts` lazily imports it).
 */
import { Component } from "@effect/ui"
import { pageComposerHostLayer, pageListHostLayer } from "@hazel/shared-screens/chat/pages/channel/host"
import { ChannelPageOrg } from "@hazel/shared-screens/chat/pages/channel/lists"
import { ThreadPanel } from "@hazel/shared-screens/chat/pages/channel/ThreadPanel"
import { Layer } from "effect"
import { channelPageWebLayer } from "../root/channel-page"

// As the channel page provides them to its own thread panel (`ChannelPage.ts`).
const WithHosts = Component.provide(ThreadPanel, (props) =>
	Layer.mergeAll(
		pageComposerHostLayer,
		pageListHostLayer,
		Layer.succeed(ChannelPageOrg, { orgSlug: props.orgSlug }),
	),
)

export const WebCallChatPanel = Component.provide(WithHosts, channelPageWebLayer)
