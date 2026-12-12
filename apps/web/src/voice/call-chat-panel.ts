/**
 * The call's chat beside the call (`VoiceStage.ts`): the channel page's thread panel on the call's
 * card's thread (`HostedThreadPanel`), on the page's own browser Layers. Loaded with the channel
 * page's chunk (`call-chat.ts` lazily imports it).
 */
import { Component } from "@effect/ui"
import { HostedThreadPanel } from "@hazel/shared-screens/chat/pages/channel/thread-panel-hosted"
import { channelPageWebLayer } from "../root/channel-page"

export const WebCallChatPanel = Component.provide(HostedThreadPanel, channelPageWebLayer)
