/**
 * The word a provider's text has for a failure worth trying again: callers decide on it, so an error
 * names it after its status (`status 400: timeout`). Empty when the text has none.
 */
export const transientHint = (text: string): string => {
	const word = /network error|timeout/i.exec(text)
	return word === null ? "" : `: ${word[0].toLowerCase()}`
}
