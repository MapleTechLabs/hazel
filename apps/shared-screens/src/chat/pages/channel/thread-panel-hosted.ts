/**
 * The channel page's thread panel outside a page (the call's chat beside its tiles, `VoiceStage`),
 * with the hosts of its list and composer as the page provides them to its own panel
 * (`ChannelPage.ts`). A host adds its channel page Layers (`ChannelPageHost`, the hubs, the composer's
 * files and drafts).
 */
import { Component } from "@effect/ui"
import { Layer } from "effect"
import { pageComposerHostLayer, pageListHostLayer } from "./host"
import { ChannelPageOrg } from "./lists"
import { ThreadPanel } from "./ThreadPanel"

export const HostedThreadPanel = Component.provide(ThreadPanel, (props) =>
	Layer.mergeAll(
		pageComposerHostLayer,
		pageListHostLayer,
		Layer.succeed(ChannelPageOrg, { orgSlug: props.orgSlug }),
	),
)
