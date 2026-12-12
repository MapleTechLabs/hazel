/** Every MCP tool, in the order `tools/list` answers them. */
import type { Tool } from "../shared"
import { customerTools } from "./customers"
import { deleteMessage, editMessage, replyInThread, sendMessage, toggleReaction } from "./messages"
import { listChannels, listNotifications, listOrganizations, readMessages, searchMessages } from "./read"
import { setStatus } from "./status"
import { createUploadUrl, uploadFile } from "./uploads"

export const tools: ReadonlyArray<Tool> = [
	listOrganizations,
	listChannels,
	readMessages,
	searchMessages,
	listNotifications,
	sendMessage,
	uploadFile,
	createUploadUrl,
	replyInThread,
	editMessage,
	deleteMessage,
	setStatus,
	toggleReaction,
	...customerTools,
]
