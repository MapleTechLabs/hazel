/** Words for counts, as the screens print them. */

export interface PluralOptions {
	/** The word for any count but one; `one` with an "s" when not given. */
	readonly many?: string
	/** How the count prints, e.g. `formatCount`'s "1,200". */
	readonly format?: (count: number) => string
}

/** "1 day", "3 days": the count and its noun, singular only for exactly one. */
export const plural = (count: number, one: string, options: PluralOptions = {}): string =>
	`${(options.format ?? String)(count)} ${count === 1 ? one : (options.many ?? `${one}s`)}`
