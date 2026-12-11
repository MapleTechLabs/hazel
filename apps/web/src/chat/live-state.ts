import type { LiveConnection } from "@hazel/shared-screens/chat/rich/live-replies"
import { accessToken } from "~/lib/access-token"
import { openLiveSocket } from "~/lib/live-socket"

/**
 * The browser's `LiveConnection` for AI replies streamed by their message's `MessageLiveObject`
 * (`@hazel/shared-screens/chat/rich/live-replies`): the app's live sockets and access token.
 */
export const liveConnection: LiveConnection["Service"] = {
	open: (reply, token) => openLiveSocket(reply.messageId, reply.channelId, token),
	readToken: accessToken.read,
	invalidateToken: accessToken.invalidate,
}
