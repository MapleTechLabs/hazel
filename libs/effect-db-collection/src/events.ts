/**
 * What the sync core reports besides rows, on the hub's `events` `PubSub`: a source entering or
 * leaving the error state, and a synced row a collection's schema could not decode.
 */
import type { SyncConnectionError, SyncSourceTerminalError } from "./errors"
import type { SourceKey } from "./types"

/** A source's connection entered (`isError`) or left the error state. */
export interface SyncErrorStateChanged {
	readonly _tag: "ErrorStateChanged"
	readonly source: SourceKey
	readonly isError: boolean
	readonly error: SyncConnectionError | SyncSourceTerminalError | undefined
}

/** A synced row the collection's schema cannot decode (the row is skipped). */
export interface SyncSchemaError {
	readonly _tag: "SchemaError"
	readonly collectionId: string | undefined
	readonly table: string
	readonly source: SourceKey
	readonly message: string
	readonly row: unknown
}

export type SyncEvent = SyncErrorStateChanged | SyncSchemaError
