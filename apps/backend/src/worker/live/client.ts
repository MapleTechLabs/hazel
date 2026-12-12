/** Calling a `MessageLiveObject` from the api Worker: encode, send, decode the exit (typed errors). */
import { InternalServerError } from "@hazel/domain"
import { Effect, Schema } from "effect"
import {
	LiveObjectStubs,
	type LiveReadRequest,
	LiveReadExit,
	LiveReadRequestJson,
	type LiveWriteRequest,
	LiveWriteExit,
	LiveWriteRequestJson,
} from "./runtime"

const unavailable = (cause: unknown) =>
	InternalServerError.withCause({ message: "The message's live state is unavailable", cause })

export const writeLive = (request: LiveWriteRequest) =>
	Effect.gen(function* () {
		// Invariant: we encode our own typed values with their own schemas, and decode replies the other side encoded with the same schemas; a failure is a bug, so a defect.
		const encoded = yield* Schema.encodeEffect(LiveWriteRequestJson)(request).pipe(Effect.orDie)
		const response = yield* (yield* LiveObjectStubs)
			.get(request.messageId)
			.write(encoded)
			.pipe(Effect.mapError(unavailable))
		return yield* yield* Schema.decodeUnknownEffect(LiveWriteExit)(response.exit).pipe(Effect.orDie)
	}).pipe(
		Effect.withSpan("MessageLive.send", {
			kind: "client",
			attributes: { "live.action": request.action._tag, "message.id": request.messageId },
		}),
	)

export const readLive = (request: LiveReadRequest) =>
	Effect.gen(function* () {
		// Invariant: we encode our own typed values with their own schemas, and decode replies the other side encoded with the same schemas; a failure is a bug, so a defect.
		const encoded = yield* Schema.encodeEffect(LiveReadRequestJson)(request).pipe(Effect.orDie)
		const response = yield* (yield* LiveObjectStubs)
			.get(request.messageId)
			.read(encoded)
			.pipe(Effect.mapError(unavailable))
		return yield* yield* Schema.decodeUnknownEffect(LiveReadExit)(response.exit).pipe(Effect.orDie)
	}).pipe(
		Effect.withSpan("MessageLive.readSend", {
			kind: "client",
			attributes: { "message.id": request.messageId },
		}),
	)
