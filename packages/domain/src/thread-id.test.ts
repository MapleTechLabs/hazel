import { MessageId } from "@hazel/schema"
import { Effect } from "effect"
import * as Digest from "effect/crypto/Digest"
import { describe, expect, it } from "vitest"
import { derivedThreadChannelId, threadChannelIdOf } from "./thread-id"

const messageId = MessageId.make("00000009-0000-4000-8000-000000000001")

describe("a thread's derived id", () => {
	it("is the same on the host's Digest as on WebCrypto, and a v4 UUID", async () => {
		const viaDigest = await Effect.runPromise(
			threadChannelIdOf(messageId).pipe(Effect.provide(Digest.layerWebCrypto)),
		)
		expect(viaDigest).toBe(await Effect.runPromise(derivedThreadChannelId(messageId)))
		// Pinned: a thread created before keeps its id.
		expect(viaDigest).toBe("8a9dbf22-f60c-487e-94a9-d6532b32a9f9")
		expect(viaDigest).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
	})
})
