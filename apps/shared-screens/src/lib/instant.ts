import { DateTime } from "effect"

/**
 * An instant as a model decodes it from an RPC answer (`JsonDate`: a `DateTime.Utc`, or a `Date`).
 * Synced rows hold plain `Date`s (`@hazel/client-data`'s `SyncedRow`): read those with `getTime()`.
 */
export type Instant = Date | DateTime.Utc

/** `at` in epoch ms. */
export const epochMsOf = (at: Instant): number =>
	DateTime.isDateTime(at) ? DateTime.toEpochMillis(at) : at.getTime()
