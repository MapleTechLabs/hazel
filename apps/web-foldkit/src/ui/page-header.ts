import type { Html, HtmlBuilder } from "foldkit/html"
import { twMerge } from "tailwind-merge"
import { IconChevronRight } from "../icons"
import { heading } from "./heading"

export interface Crumb<M = never> {
	readonly label: string
	/** Absent: the current page. */
	readonly href?: string
	/** Sent instead of following `href` (a form with unsaved changes asks first). */
	readonly onClick?: M
}

/**
 * A page's column: the header, then its sections, 24px apart, with the app's side gutter. Every
 * settings page, tab and top-level list sits in one; don't restate `flex flex-col gap-6 px-4 lg:px-8`.
 */
export const pageLayout = <M>(
	h: HtmlBuilder<M>,
	options: Readonly<{ className?: string }>,
	children: ReadonlyArray<Html>,
): Html => h.div([h.Class(twMerge("flex flex-col gap-6 px-4 lg:px-8", options.className))], [...children])
