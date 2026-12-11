import type { SyncSourceKind } from "@hazel/domain/sync"

/** A source object, `<kind>:<id>`: `org:<organizationId>`, `channel:<channelId>`, `user:<userId>`. */
export type SourceKey = `${SyncSourceKind}:${string}`

export const sourceKey = (kind: SyncSourceKind, id: string): SourceKey => `${kind}:${id}`

export const parseSourceKey = (key: SourceKey): { readonly kind: SyncSourceKind; readonly id: string } => {
	const at = key.indexOf(":")
	return { kind: key.slice(0, at) as SyncSourceKind, id: key.slice(at + 1) }
}

/**
 * Result of the app's token reader: a token; `null` when there is no session; `"unavailable"` when
 * the API did not answer (says nothing about the session).
 */
export type SyncTokenResult = string | null | "unavailable"

/** The subset of the DOM `WebSocket` the connection uses, so tests can inject a fake. */
export interface WebSocketLike {
	readonly readyState: number
	onopen: ((event: unknown) => void) | null
	onmessage: ((event: { readonly data: unknown }) => void) | null
	onclose: ((event: { readonly code: number; readonly reason: string }) => void) | null
	onerror: ((event: unknown) => void) | null
	send(data: string): void
	close(code?: number, reason?: string): void
	/**
	 * Present on a socket that can carry its first frame with its open (a mux stream): call it
	 * before the socket opens instead of sending the frame on `onopen`. The frame goes out exactly
	 * once, either way.
	 */
	sendFirst?(data: string): void
}

/**
 * The reasons a connection closes a socket with when it stopped answering (no frame after a `Ping`).
 * Over the mux this says the shared socket may be dead too (`SyncMux.closeStream`).
 */
export const UNANSWERED_CLOSE_REASONS: ReadonlySet<string> = new Set(["heartbeat", "verify"])

export type WebSocketConstructor = new (url: string, protocols: string | Array<string>) => WebSocketLike

/**
 * Configuration for exponential backoff on connection errors
 */
export interface BackoffConfig {
	/**
	 * Initial delay in milliseconds before first retry
	 * @default 1000
	 */
	initialDelayMs?: number

	/**
	 * Maximum delay in milliseconds between retries
	 * @default 30000
	 */
	maxDelayMs?: number

	/**
	 * Multiplier for exponential backoff (delay = delay * multiplier)
	 * @default 2
	 */
	multiplier?: number

	/**
	 * Whether to add random jitter to delays (helps prevent thundering herd)
	 * @default true
	 */
	jitter?: boolean
}
