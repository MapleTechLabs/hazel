/**
 * The one way a table cell shows when something happened ("Sent", "Added", "Received"): a muted,
 * single-line relative time ("just now", "5 minutes ago", "2 days ago") against the Model's clock.
 */
import type { Tessera } from "@hazel/ui/vocabulary/index"
import { formatDistanceStrict } from "./format-distance"

/** `just now` under a minute; else `5 minutes ago`, `2 days ago`. A time slightly ahead (clock skew) reads `just now`. */
export const formatRelativeTime = (atMs: number, nowMs: number): string =>
	nowMs - atMs < 60_000 ? "just now" : formatDistanceStrict(atMs, nowMs)

/** A table cell's time: muted, one line, `—` when there is none. */
export const relativeTimeText = <Msg>(h: Tessera.H<Msg>, atMs: number | null, nowMs: number) =>
	h.text
		.role("label")
		.tone("muted")
		.truncate()
		.children(atMs === null ? "—" : formatRelativeTime(atMs, nowMs))
