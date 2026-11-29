/**
 * Cold-start milestones, to the shell's signposts (`__native.mark`, `Hazel/AppRuntime.swift`): each
 * is an `os_signpost` event in Instruments and a log line with the time since the process started.
 * A host without it (the effect-ui gallery) ignores them.
 */
declare const __native: { readonly mark?: (name: string) => void } | undefined

const seen = new Set<string>()

/** `name` reached; only the first of each name counts (a cold start's). */
export const mark = (name: string): void => {
	if (seen.has(name)) return
	seen.add(name)
	if (typeof __native !== "undefined") __native.mark?.(name)
}
