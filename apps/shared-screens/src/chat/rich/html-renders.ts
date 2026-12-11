/**
 * HTML renders' signed URLs as a query (today's `MintHtmlRenderUrl`): one `queryMany` entry per
 * message and render. The URL lives for an hour; it goes stale well before, so a frame mounted
 * later (or the fullscreen dialog) gets a fresh one.
 */
import { Query } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import { ChannelId, HtmlRenderId, MessageId } from "@hazel/schema"
import { Effect, Schema } from "effect"
import { failCommon } from "../../lib/failure-message"

/** Why there is no URL: the message is gone or no longer shows the render, or anything else. */
export const RenderUrlFailure = Schema.Literals(["NotFound", "Unavailable"])
export type RenderUrlFailure = typeof RenderUrlFailure.Type

export class GetHtmlRenderUrl extends Query.Service<GetHtmlRenderUrl>()("hazel/chat/GetHtmlRenderUrl", {
	args: { channelId: ChannelId, messageId: MessageId, renderId: HtmlRenderId },
	success: Schema.String,
	error: RenderUrlFailure,
	staleTime: "30 minutes",
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return (ref) =>
				rpc("message.htmlRenderUrl", ref).pipe(
					Effect.map(({ url }) => url),
					Effect.catchTag("MessageNotFoundError", () => Effect.fail("NotFound" as const)),
					failCommon<"NotFound">(),
					// BOUNDARY: offline, signed out or the server: the frame shows its failure the same way.
					Effect.tapError((failure) =>
						failure === "NotFound"
							? Effect.void
							: Effect.logWarning("html render url failed", failure),
					),
					Effect.mapError((failure): RenderUrlFailure =>
						failure === "NotFound" ? failure : "Unavailable",
					),
				)
		}),
	)
}

/** One render's frame in the list: its message, the render and how it starts. */
export interface RenderRow {
	readonly channelId: ChannelId
	readonly messageId: MessageId
	readonly renderId: HtmlRenderId
	readonly title: string
	readonly height: number
}

export const renderArgsOf = (row: Pick<RenderRow, "channelId" | "messageId" | "renderId">) => ({
	channelId: row.channelId,
	messageId: row.messageId,
	renderId: row.renderId,
})

export const decodeRenderId = Schema.decodeUnknownOption(HtmlRenderId)
