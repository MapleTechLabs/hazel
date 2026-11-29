// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The channel page's message lists (the channel's and the open thread's): each over the shared
 * requests of `../../hosted` for its own channel, in the page's organization (`ChannelPageOrg`,
 * which the page provides).
 */
import { Component } from "@effect/ui"
import { Context, Effect, Layer } from "effect"
import { messageListHostLayer } from "../../hosted"
import { MessageList } from "../../MessageList"

/** The page's organization, for the routes its rows open (a profile, a DM). */
export class ChannelPageOrg extends Context.Service<ChannelPageOrg, { readonly orgSlug: string }>()(
	"hazel/chat/ChannelPageOrg",
) {}

/** A list of the page, built once per list (its channel is its key). */
export const PageMessageList = Component.provide(MessageList, (props) =>
	Layer.unwrap(
		Effect.map(Effect.service(ChannelPageOrg), ({ orgSlug }) =>
			messageListHostLayer(orgSlug, props.channelId),
		),
	),
)
