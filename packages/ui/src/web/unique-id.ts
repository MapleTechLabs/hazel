/** The ids handed out so far: one sequence for every primitive, so two never collide in a document. */
const sequence = (function* () {
	for (let n = 1; ; n += 1) yield n
})()

/** A document-unique element id, `ts-<prefix>-<n>`, for ARIA wiring (`aria-labelledby`, `aria-controls`). */
export const uniqueId = (prefix: string): string => `ts-${prefix}-${sequence.next().value.toString(36)}`
