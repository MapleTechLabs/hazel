import type { Attribute, Html, HtmlBuilder } from "foldkit/html"

/**
 * Where a Foldkit view leaves room for an Effect UI screen the shell renders as its own child
 * (`src/root/portal.ts` moves it in). Foldkit leaves the element's children alone. Part of the adapter.
 */
export type HoleName = "dms"

export const HOLE_ATTRIBUTE = "data-hazel-hole"
/** The hole's key, so a child keyed the same lands only in its own hole, never the page it replaces. */
export const HOLE_KEY_ATTRIBUTE = "data-hazel-hole-key"
