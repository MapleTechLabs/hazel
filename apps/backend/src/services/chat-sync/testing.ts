/** For tests: chat-sync providers whose every client records its calls instead of sending. */
import type { ExternalMessageId, ExternalThreadId } from "@hazel/schema"
import { Effect, Layer, Option } from "effect"
import type { ChatSyncInbound } from "./chat-sync-inbound"
import { ChatSyncProviders, chatSyncProvidersOf } from "./chat-sync-providers"
import {
	type ChatSyncClient,
	ChatSyncProviderApiError,
	type ChatSyncProviderId,
	notInWorkspaceError,
} from "./provider"
import { chatSyncProviders } from "./providers"

/** One provider call a recording client saw. */
export interface ChatSyncCall {
	readonly op: string
	readonly externalChannelId?: string
	readonly externalMessageId?: string
	readonly content?: string
	readonly emoji?: string
}

/**
 * Every provider's client records each call and answers with fresh external ids. Set `fail` to
 * make calls fail (with that status), or `defect` to make them die, until it is cleared.
 */
export const makeRecordingChatSyncProviders = (options?: { readonly attachmentPublicUrlBase?: string }) => {
	const calls: Array<ChatSyncCall> = []
	/**
	 * Each external channel's past messages, oldest first, as `fetchHistory` serves them (pages
	 * newest first, the cursor an index). Set per test.
	 */
	const history = new Map<string, ReadonlyArray<ChatSyncInbound>>()
	/** External channels a new link prepared (kept apart: every link makes one). */
	const prepared: Array<string> = []
	/** External channels outside their connection's workspace: `prepareLink` refuses them. */
	const foreign = new Set<string>()
	/**
	 * What `downloadAttachment` answers per URL: the file, or the status it fails with. A URL not
	 * here fails with 404 (the provider no longer has it).
	 */
	const attachmentFiles = new Map<
		string,
		{ readonly bytes: Uint8Array<ArrayBuffer>; readonly contentType: string } | number
	>()
	const control: { fail: number | undefined; defect: boolean } = { fail: undefined, defect: false }
	let counter = 0
	// Past the integers a number holds exactly, so counted as a bigint: each id is its own.
	const nextId = () => String(900000000000000000n + BigInt(++counter))

	const recordingClient = (provider: string): ChatSyncClient => {
		const record = <A>(call: ChatSyncCall, value: () => A) =>
			Effect.suspend(() => {
				if (control.defect) return Effect.die(new Error(`${call.op} died`))
				if (control.fail !== undefined) {
					return Effect.fail(
						new ChatSyncProviderApiError({
							provider,
							message: `${call.op} failed`,
							status: control.fail,
						}),
					)
				}
				calls.push(call)
				return Effect.succeed(value())
			})
		return {
			downloadAttachment: ({ url }) =>
				Effect.flatMap(
					record({ op: "downloadAttachment", content: url }, () => attachmentFiles.get(url) ?? 404),
					(file) =>
						typeof file === "number"
							? Effect.fail(
									new ChatSyncProviderApiError({
										provider,
										message: "download failed",
										status: file,
									}),
								)
							: Effect.succeed(file),
				),
			prepareLink: (link) =>
				foreign.has(link.externalChannelId)
					? Effect.fail(notInWorkspaceError(provider))
					: Effect.sync(() => void prepared.push(link.externalChannelId)),
			fetchHistory: (params) =>
				record({ op: "fetchHistory", externalChannelId: params.externalChannelId }, () => {
					const all = history.get(params.externalChannelId) ?? []
					const end = params.cursor === null ? all.length : Number(params.cursor)
					const start = Math.max(0, end - params.limit)
					return { messages: all.slice(start, end), cursor: start > 0 ? String(start) : null }
				}),
			postMessage: ({ link }, message) =>
				record(
					{
						op: message.attachments.length > 0 ? "createMessageWithAttachments" : "createMessage",
						externalChannelId: link.externalChannelId,
						content: message.content,
					},
					() => nextId() as ExternalMessageId,
				),
			updateMessage: ({ link }, message) =>
				record(
					{
						op: "updateMessage",
						externalChannelId: link.externalChannelId,
						externalMessageId: message.externalMessageId,
						content: message.content,
					},
					() => undefined,
				),
			deleteMessage: ({ link }, message) =>
				record(
					{
						op: "deleteMessage",
						externalChannelId: link.externalChannelId,
						externalMessageId: message.externalMessageId,
					},
					() => undefined,
				),
			addReaction: ({ link }, reaction) =>
				record(
					{
						op: "addReaction",
						externalChannelId: link.externalChannelId,
						externalMessageId: reaction.externalMessageId,
						emoji: reaction.emoji,
					},
					() => undefined,
				),
			removeReaction: ({ link }, reaction) =>
				record(
					{
						op: "removeReaction",
						externalChannelId: link.externalChannelId,
						externalMessageId: reaction.externalMessageId,
						emoji: reaction.emoji,
					},
					() => undefined,
				),
			// As a real client answers: the thread's link key (Discord's is the message's id too).
			createThread: ({ link }, thread) =>
				record(
					{
						op: "createThread",
						externalChannelId: link.externalChannelId,
						externalMessageId: thread.externalMessageId,
						content: thread.name,
					},
					() =>
						chatSyncProviders[link.provider as ChatSyncProviderId].threadChannelId(
							link.externalChannelId,
							thread.externalMessageId,
						) as ExternalThreadId,
				),
		}
	}

	const layer = Layer.succeed(
		ChatSyncProviders,
		chatSyncProvidersOf(
			Object.fromEntries(Object.keys(chatSyncProviders).map((id) => [id, recordingClient(id)])),
			Option.fromNullishOr(options?.attachmentPublicUrlBase),
		),
	)

	return { layer, calls, prepared, control, history, foreign, attachmentFiles }
}
