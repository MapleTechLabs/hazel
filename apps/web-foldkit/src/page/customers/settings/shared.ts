import type { Html, HtmlBuilder } from "foldkit/html"
import { callout } from "../../../ui/callout"
import { type Crumb, pageLayout } from "../../../ui/page-header"
import type { Shared } from "../../contract"

/**
 * What the Customers settings pages (signals, sources, unmatched) share: who may change
 * settings, and the page frame (breadcrumb, title, actions, read-only notice).
 */

/** Settings, rules and data sources are for admins and owners; members see them read-only. */
export const isCustomersAdmin = (shared: Shared): boolean =>
	shared.member?.role === "admin" || shared.member?.role === "owner"
