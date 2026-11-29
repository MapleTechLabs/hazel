/**
 * DOM events as Streams: listeners that live as long as the Stream runs, the viewport's media
 * queries, and key bindings (one key press each, as the app's keymap binds them). Ported from
 * Foldkit's `Dom` helpers (MIT), which the app used before it moved to Effect UI.
 */
import { Effect, Option, Queue, Stream } from "effect"

type Target = EventTarget | (() => EventTarget)

/** Every event a window or a document fires, by type. */
type EventMap = WindowEventMap & DocumentEventMap

const resolveTarget = (target: Target): EventTarget => (typeof target === "function" ? target() : target)

interface FilterMapConfig<K extends keyof EventMap, A> {
	readonly target: Target
	readonly type: K
	readonly filterMapEvent: (event: EventMap[K]) => Option.Option<A>
	readonly options?: AddEventListenerOptions | undefined
}

/** Each event of `type` on `target` that `filterMapEvent` keeps. */
export const streamFromEventFilterMap = <K extends keyof EventMap, A>(
	config: FilterMapConfig<K, A>,
): Stream.Stream<A> =>
	Stream.callback<A>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const target = resolveTarget(config.target)
				const handleEvent = (event: Event) => {
					// SAFETY: the listener is registered for `config.type`, so the event is that type's.
					const output = config.filterMapEvent(event as EventMap[K])
					if (Option.isSome(output)) Queue.offerUnsafe(queue, output.value)
				}
				target.addEventListener(config.type, handleEvent, config.options)
				return { target, handleEvent }
			}),
			({ target, handleEvent }) =>
				Effect.sync(() => target.removeEventListener(config.type, handleEvent, config.options)),
		).pipe(Effect.flatMap(() => Effect.never)),
	)

/** Each event of `type` on `target`, mapped. */
export const streamFromEvent = <K extends keyof EventMap, A>(config: {
	readonly target: Target
	readonly type: K
	readonly mapEvent: (event: EventMap[K]) => A
	readonly options?: AddEventListenerOptions
}): Stream.Stream<A> =>
	streamFromEventFilterMap<K, A>({
		target: config.target,
		type: config.type,
		filterMapEvent: (event) => Option.some(config.mapEvent(event)),
		options: config.options,
	})

/** As `streamFromEventFilterMap`, and the browser's default is cancelled for every event kept. */
export const streamFromEventFilterMapPreventDefault = <K extends keyof EventMap, A>(
	config: FilterMapConfig<K, A>,
): Stream.Stream<A> =>
	streamFromEventFilterMap({
		...config,
		options: { ...config.options, passive: false },
		filterMapEvent: (event) => {
			const output = config.filterMapEvent(event)
			if (Option.isSome(output)) event.preventDefault()
			return output
		},
	})

/** Whether `query` matches: now, then on every change. */
export const streamFromMediaQuery = (query: string): Stream.Stream<boolean> =>
	Stream.callback<boolean>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const list = window.matchMedia(query)
				const handleChange = (event: MediaQueryListEvent) => Queue.offerUnsafe(queue, event.matches)
				Queue.offerUnsafe(queue, list.matches)
				list.addEventListener("change", handleChange)
				return { list, handleChange }
			}),
			({ list, handleChange }) => Effect.sync(() => list.removeEventListener("change", handleChange)),
		).pipe(Effect.flatMap(() => Effect.never)),
	)

// KEY BINDINGS

/** Whether a binding fires while focus is in a field or an editable. */
export type WhileTyping = "Suppress" | "Allow"

/** One key press (`"Mod+K"`, `"Alt+ArrowUp"`, `"Escape"`) and what it emits. */
export interface KeyBinding<Output> {
	readonly keys: string
	readonly mapEvent: (event: KeyboardEvent) => Output
	readonly isEnabled?: boolean | undefined
	/** `"Suppress"` by default. */
	readonly whileTyping?: WhileTyping | undefined
	/** True by default. */
	readonly preventDefault?: boolean | undefined
}

interface Press {
	readonly key: string
	readonly isAltRequired: boolean
	readonly isControlRequired: boolean
	readonly isMetaRequired: boolean
	readonly isModRequired: boolean
	readonly isShiftRequired: boolean
}

const MODIFIER_KEYS = new Set([
	"alt",
	"altgraph",
	"capslock",
	"control",
	"fn",
	"fnlock",
	"hyper",
	"meta",
	"numlock",
	"os",
	"scrolllock",
	"shift",
	"super",
	"symbol",
	"symbollock",
])

const normalizeKey = (key: string) => {
	if (key === " ") return key
	const normalized = key.trim().toLowerCase()
	return normalized === "space" ? " " : normalized === "plus" ? "+" : normalized
}

const parsePress = (keys: string): Press => {
	const tokens = keys.split("+").map((token) => token.trim().toLowerCase())
	const modifiers = tokens.slice(0, -1)
	return {
		key: normalizeKey(tokens.at(-1) ?? ""),
		isAltRequired: modifiers.includes("alt"),
		isControlRequired: modifiers.includes("control"),
		isMetaRequired: modifiers.includes("meta"),
		isModRequired: modifiers.includes("mod"),
		isShiftRequired: modifiers.includes("shift"),
	}
}

type ModKey = "Control" | "Meta"

const pressMatches = (press: Press, event: KeyboardEvent, modKey: ModKey) =>
	press.key === normalizeKey(event.key) &&
	press.isAltRequired === event.altKey &&
	(press.isControlRequired || (press.isModRequired && modKey === "Control")) === event.ctrlKey &&
	(press.isMetaRequired || (press.isModRequired && modKey === "Meta")) === event.metaKey &&
	press.isShiftRequired === event.shiftKey

const isEditableTarget = (target: EventTarget) => {
	if (!(target instanceof HTMLElement)) return false
	const tag = target.tagName.toLowerCase()
	return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable
}

/** Some browsers report the keydown that confirms an IME conversion with keyCode 229. */
const isImeComposition = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229

/**
 * The bindings' outputs as their keys are pressed on the document: the first enabled binding that
 * matches wins, a repeat (a held key) is ignored, a press something already handled is too.
 */
export const streamFromKeyBindings = <Output>(config: {
	readonly bindings: ReadonlyArray<KeyBinding<Output>>
}): Stream.Stream<Output> => {
	const bindings = config.bindings
		.filter((binding) => binding.isEnabled !== false)
		.map((binding) => ({
			press: parsePress(binding.keys),
			mapEvent: binding.mapEvent,
			whileTyping: binding.whileTyping ?? "Suppress",
			preventDefault: binding.preventDefault ?? true,
		}))
	return Stream.callback<Output>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const modKey: ModKey = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent) ? "Meta" : "Control"
				const handleEvent = (event: KeyboardEvent) => {
					if (event.defaultPrevented || isImeComposition(event) || event.repeat) return
					if (MODIFIER_KEYS.has(normalizeKey(event.key))) return
					const isEditable = event.composedPath().some(isEditableTarget)
					const binding = bindings.find(
						(candidate) =>
							(!isEditable || candidate.whileTyping === "Allow") &&
							pressMatches(candidate.press, event, modKey),
					)
					if (binding === undefined) return
					if (binding.preventDefault) event.preventDefault()
					Queue.offerUnsafe(queue, binding.mapEvent(event))
				}
				document.addEventListener("keydown", handleEvent)
				return handleEvent
			}),
			(handleEvent) => Effect.sync(() => document.removeEventListener("keydown", handleEvent)),
		).pipe(Effect.flatMap(() => Effect.never)),
	)
}
