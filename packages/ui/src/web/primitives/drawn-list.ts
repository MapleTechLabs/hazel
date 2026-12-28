/**
 * Lets a control skip a redraw when a list prop holds the same values as the one it drew. A list
 * written inside a view is a new array on every render, so its identity says nothing.
 *
 * It compares with a copy, not with the list itself: an app may change an item in place and pass it
 * in a new array, and then the remembered item would have changed too.
 */
import type { Plain } from "./define.ts"

/** Deeper than any list in the vocabulary (a menu's submenus end at 5); stops a cycle. */
const MAX_DEPTH = 8

// oxlint-disable-next-line anti-slop/no-object-parameters -- tells plain data from everything else
const isPlainObject = (value: object): value is Record<string, unknown> => {
	const prototype: unknown = Object.getPrototypeOf(value)
	return prototype === Object.prototype || prototype === null
}

/** A deep copy of plain data, or undefined when `value` holds anything else (a function, a class instance). */
const copyOf = (value: unknown, depth: number): Plain | undefined => {
	if (
		value === null ||
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	)
		return value
	if (typeof value !== "object" || depth > MAX_DEPTH) return undefined
	if (Array.isArray(value)) {
		const copy: Array<Plain> = []
		for (const item of value) {
			const copied = copyOf(item, depth + 1)
			if (copied === undefined) return undefined
			copy.push(copied)
		}
		return copy
	}
	if (!isPlainObject(value)) return undefined
	const copy: Record<string, Plain> = {}
	for (const key of Object.keys(value)) {
		// An optional field written as `undefined` is the same as one left out.
		if (value[key] === undefined) continue
		const copied = copyOf(value[key], depth + 1)
		if (copied === undefined) return undefined
		copy[key] = copied
	}
	return copy
}

/** Whether `value` is plain data with the values of `copy`. */
const matches = (copy: Plain | undefined, value: unknown): boolean => {
	if (typeof copy !== "object" || copy === null) return Object.is(copy, value)
	if (typeof value !== "object" || value === null) return false
	if (Array.isArray(copy)) {
		if (!Array.isArray(value) || copy.length !== value.length) return false
		for (let index = 0; index < copy.length; index++)
			if (!matches(copy[index], value[index])) return false
		return true
	}
	if (Array.isArray(value) || !isPlainObject(value)) return false
	const fields = copy as Readonly<Record<string, Plain>>
	for (const key of Object.keys(value)) if (!matches(fields[key], value[key])) return false
	for (const key of Object.keys(fields)) if (value[key] === undefined) return false
	return true
}

export interface DrawnList {
	/** Whether `value` holds what was last drawn. Never for a list that is not plain data. */
	// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the list may hold anything
	readonly same: (value: unknown) => boolean
	/**
	 * Remembers `value` and gives back the list to draw from: the copy, so that a click or a hover later
	 * reads the values on screen, or `value` itself when it is not plain data.
	 */
	readonly take: <A>(value: A) => A
	readonly forget: () => void
}

export const drawnList = (): DrawnList => {
	let copy: Plain | undefined
	return {
		same: (value) => copy !== undefined && matches(copy, value),
		take: (value) => {
			copy = Array.isArray(value) ? copyOf(value, 0) : undefined
			// SAFETY: the copy has the fields and values of `value`, without those that are `undefined`.
			return copy === undefined ? value : (copy as typeof value)
		},
		forget: () => {
			copy = undefined
		},
	}
}
