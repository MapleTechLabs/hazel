// Shared by every primitive that shows a key hint (lanes A2, A3, A4). No `primitive` export.
/** A shown hint's glyphs and words as ARIA key names (`KeyboardEvent.key`). */
const KEY_NAMES = new Map<string, string>([
	["⌘", "Meta"],
	["cmd", "Meta"],
	["meta", "Meta"],
	["⇧", "Shift"],
	["shift", "Shift"],
	["⌥", "Alt"],
	["alt", "Alt"],
	["opt", "Alt"],
	["option", "Alt"],
	["⌃", "Control"],
	["ctrl", "Control"],
	["control", "Control"],
	["↵", "Enter"],
	["⏎", "Enter"],
	["enter", "Enter"],
	["return", "Enter"],
	["⌫", "Backspace"],
	["⌦", "Delete"],
	["del", "Delete"],
	["delete", "Delete"],
	["esc", "Escape"],
	["escape", "Escape"],
	["⇥", "Tab"],
	["tab", "Tab"],
	["space", "Space"],
	["↑", "ArrowUp"],
	["↓", "ArrowDown"],
	["←", "ArrowLeft"],
	["→", "ArrowRight"],
])

/**
 * `aria-keyshortcuts` for a shown hint (`⌘K`, `⇧⌘K`, `Ctrl+Shift+P`, `U`): ARIA key names joined by
 * `+`, or nothing when a part has no name, so assistive tech is never handed a glyph. The hint itself
 * stays visual (its `kbd` is hidden from them).
 */
export const ariaKeys = (hint: string): string | undefined => {
	const parts = hint.includes("+")
		? hint.split("+").map((part) => part.trim())
		: [...hint.replace(/\s+/g, "")].reduce<Array<string>>((out, char) => {
				// Glyphs are one key each; a run of letters or digits is one key (`F12`, `Esc`).
				const last = out.at(-1)
				if (last !== undefined && /^[\p{L}\p{N}]+$/u.test(last) && /[\p{L}\p{N}]/u.test(char))
					out[out.length - 1] = last + char
				else out.push(char)
				return out
			}, [])
	const names = parts.map((part) => {
		if (part === "") return undefined
		const named = KEY_NAMES.get(part.toLowerCase()) ?? KEY_NAMES.get(part)
		if (named !== undefined) return named
		// One character, or a function key, names itself.
		if ([...part].length === 1 || /^F\d{1,2}$/i.test(part)) return part.toUpperCase()
		return undefined
	})
	return names.length > 0 && names.every((name) => name !== undefined) ? names.join("+") : undefined
}
