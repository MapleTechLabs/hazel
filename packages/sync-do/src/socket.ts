/**
 * The workerd end of a WebSocket, in one place: the typed `WebSocketPair`, the `101` response,
 * sends and closes that never throw, frame decoding, the hibernation attachment, and the Durable
 * Object socket handlers. The sync objects, `MessageLiveObject`, the bot gateway and the sync route
 * all go through it.
 *
 * An edge module (`docs/effect-first-platform-plan.md`, rule 4): workerd's socket calls throw once
 * a socket is closing, and this is where that is caught.
 *
 * BOUNDARY: an attachment is whatever workerd kept for the socket; callers narrow it with a guard.
 */
import { Effect, type Option, Schema } from "effect"
import type { Socket } from "effect/socket"

/** The server end of a workerd socket: the calls an object makes (a subset of `WebSocket`). */
export interface SyncSocket {
	readonly readyState?: number
	send(data: string): void
	close(code?: number, reason?: string): void
	serializeAttachment(value: unknown): void
	deserializeAttachment(): unknown
}

/**
 * A workerd socket the Worker itself holds (not hibernated): it must `accept` before it sends or
 * closes. It is also an effect `Socket.WebSocketLike` (`Socket.fromWebSocket`).
 */
export type WorkerdSocket = SyncSocket &
	Socket.WebSocketLike & {
		accept(): void
	}

/** `WebSocket.OPEN`. */
export const SOCKET_OPEN = 1

/** The two ends of a `WebSocketPair`: `client` goes in the `101`, `server` stays with the object. */
export interface SocketPair {
	readonly client: unknown
	readonly server: WorkerdSocket
}

/** A `WebSocketPair` (workerd only). */
export const makeSocketPair = (): SocketPair => {
	// SAFETY: workerd defines `WebSocketPair` globally; this module runs only there.
	const { WebSocketPair } = globalThis as typeof globalThis & {
		readonly WebSocketPair: new () => Record<0 | 1, WorkerdSocket>
	}
	const pair = new WebSocketPair()
	return { client: pair[0], server: pair[1] }
}

/**
 * The `Sec-WebSocket-Protocol` to answer an upgrade with: `protocol` when the request offered it.
 * Clients send the token as the second entry; only the protocol is echoed.
 */
export const echoedProtocol = (request: Request, protocol: string): string | undefined =>
	(request.headers.get("Sec-WebSocket-Protocol") ?? "")
		.split(",")
		.map((entry) => entry.trim())
		.includes(protocol)
		? protocol
		: undefined

/** The socket a Durable Object's `101` answered with (`Response.webSocket`), if any. */
export const upgradedSocket = (response: Response): WorkerdSocket | undefined =>
	(response as { readonly webSocket?: WorkerdSocket | null }).webSocket ?? undefined

/** The `101` that hands `client` to the caller, echoing `protocol` when given. */
export const upgradeResponse = (client: unknown, protocol?: string): Response => {
	const headers = new Headers()
	if (protocol !== undefined) headers.set("Sec-WebSocket-Protocol", protocol)
	return new Response(null, { status: 101, webSocket: client, headers } as ResponseInit)
}

/** Sends `text`; `false` when the socket is closing (its close event cleans up). */
export const sendText = (socket: Pick<SyncSocket, "send">, text: string): boolean => {
	try {
		socket.send(text)
		return true
	} catch {
		return false
	}
}

/** Closes `socket`; one already closed is left as it is. */
export const closeSocket = (socket: Pick<SyncSocket, "close">, code: number, reason: string): void => {
	try {
		socket.close(code, reason)
	} catch {
		// Already closed.
	}
}

/** A message's text (binary frames are UTF-8). */
export const messageText = (message: string | ArrayBuffer): string =>
	typeof message === "string" ? message : new TextDecoder().decode(message)

/** Decodes a JSON frame with `schema`: `None` for text that is not JSON or not the schema. */
export const frameDecoder = <S extends Schema.ConstraintDecoder<unknown>>(schema: S) => {
	const decode = Schema.decodeUnknownOption(Schema.fromJsonString(schema))
	return (message: string | ArrayBuffer): Option.Option<S["Type"]> => decode(messageText(message))
}

/** The attachment on `socket` when `is` recognises it (sockets adopted by an older build may differ). */
export const readAttachment = <A>(socket: SyncSocket, is: (value: unknown) => value is A): A | undefined => {
	const value = socket.deserializeAttachment()
	return is(value) ? value : undefined
}

/** What alchemy's `Cloudflare.WebSocket` wraps: the raw workerd socket. */
export interface HostedSocket {
	readonly ws: unknown
}

/** The workerd socket under a hosted one. */
export const rawSocket = (socket: HostedSocket): SyncSocket => socket.ws as SyncSocket

/** The socket calls a Durable Object forwards to the runtime that owns its sockets. */
export interface SocketRuntime<R> {
	readonly onMessage: (socket: SyncSocket, message: string | ArrayBuffer) => Effect.Effect<void, never, R>
	readonly onClose: (socket: SyncSocket) => Effect.Effect<void>
}

/**
 * The Durable Object's `webSocketMessage`, `webSocketClose` and `webSocketError` over `runtime`.
 * An errored socket is gone too: it runs the close path (so presence goes offline).
 */
export const socketHandlers = <R>(label: string, runtime: SocketRuntime<R>) => ({
	webSocketMessage: (socket: HostedSocket, message: string | ArrayBuffer) =>
		runtime.onMessage(rawSocket(socket), message),
	webSocketClose: (socket: HostedSocket) => runtime.onClose(rawSocket(socket)),
	webSocketError: (socket: HostedSocket, error: unknown) =>
		Effect.logWarning(`${label} socket errored`, error).pipe(
			Effect.andThen(runtime.onClose(rawSocket(socket))),
		),
})

/** Writes `socket`'s attachment; `false` when the socket is closing. */
export const writeAttachment = <A>(socket: Pick<SyncSocket, "serializeAttachment">, value: A): boolean => {
	try {
		socket.serializeAttachment(value)
		return true
	} catch {
		return false
	}
}
