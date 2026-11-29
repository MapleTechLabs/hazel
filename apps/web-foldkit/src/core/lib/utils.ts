import { DateTime } from "effect"

/**
 * Convert a `Date | DateTime.Utc` to epoch milliseconds.
 * Handles the Effect v4 change where Schema models may return `DateTime.Utc` instead of `Date`.
 */
export function toEpochMs(d: Date | DateTime.Utc): number {
	return d instanceof Date ? d.getTime() : d.epochMilliseconds
}
