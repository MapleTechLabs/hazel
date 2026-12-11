import { ChannelId, type MessageId } from "@hazel/schema"
import { Effect } from "effect"
import { Digest } from "effect/crypto"
import { uuidFromHash } from "./uuid"

/**
 * What a thread is called until someone renames it. Automatic naming renames only a thread still
 * called this (`ai.nameThread`'s `onlyIfName`), so a thread made with another name keeps it.
 */
export const DEFAULT_THREAD_NAME = "Thread"
/** The thread of a call's card (`voice_calls`): the call's chat, which keeps this name. */
export const CALL_CHAT_NAME = "Call chat"

/**
 * The id a thread on `messageId` gets when its creator names none (`channel.createThread`): derived
 * from the message, so a retried or racing create answers with the same thread instead of opening
 * another. The first 16 bytes of a SHA-256, shaped as an RFC 4122 v4 UUID. Client and server both
 * compute it, so it runs on the WebCrypto every host has.
 */
export const derivedThreadChannelId = (messageId: MessageId): Effect.Effect<ChannelId> =>
	Digest.Digest.use((digest) =>
		digest.digest(Digest.sha256, new TextEncoder().encode(`hazel.thread:${messageId}`)),
	).pipe(
		Effect.map((hash) => ChannelId.make(uuidFromHash(hash, 4))),
		Effect.provide(Digest.layerWebCrypto),
	)
