// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The `ShortcutRecorder` extension on the web (lane PS7): today's keybind button and recorder
 * (`keybinds/view.ts` `recorder`, `keybinds/subscription.ts`). The button shows the key's caps; while
 * recording it shows the modifiers held and a pulsing dot, and every key press is caught on the
 * window before anything else (the app's own hotkeys, the browser's), so ⌘K records ⌘K instead of
 * opening the palette.
 */
import {
	comboOfPress,
	heldModifiers,
	type KeyCombo,
	MODIFIER_ORDER,
	type Platform,
} from "@hazel/shared-screens/lib/keybindings/key-combo"
import { type Modifiers, ShortcutRecorderExtension } from "@hazel/shared-screens/my-settings/ShortcutRecorder"
import { registerWebExtension } from "@hazel/ui/web/extensions"
import { Option } from "effect"
import { twJoin } from "tailwind-merge"

type Props = typeof ShortcutRecorderExtension.props.Type

export interface RecorderHandlers {
	readonly held: (modifiers: Modifiers) => void
	readonly combo: (combo: KeyCombo) => void
	readonly cancel: () => void
}

const modifiersOf = (event: KeyboardEvent, platform: Platform): Modifiers => {
	const held = heldModifiers(event, platform)
	return MODIFIER_ORDER.filter((modifier) => held.has(modifier))
}

/**
 * Takes every key press on `target` while it runs. Escape alone cancels; a press outside `inside`
 * or the window losing focus does too. Answers the function that stops it.
 */
export const listenForShortcut = (
	target: Window,
	platform: Platform,
	inside: (node: EventTarget | null) => boolean,
	handlers: RecorderHandlers,
): (() => void) => {
	const onKeyDown = (event: KeyboardEvent) => {
		event.preventDefault()
		event.stopImmediatePropagation()
		if (event.isComposing || event.repeat) return
		const noModifiers = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
		if (event.key === "Escape" && noModifiers) return handlers.cancel()
		Option.match(comboOfPress(event, platform), {
			onNone: () => handlers.held(modifiersOf(event, platform)),
			onSome: handlers.combo,
		})
	}
	const onKeyUp = (event: KeyboardEvent) => {
		event.preventDefault()
		event.stopImmediatePropagation()
		handlers.held(modifiersOf(event, platform))
	}
	const onPointerDown = (event: PointerEvent) => {
		if (!inside(event.target)) handlers.cancel()
	}
	const onBlur = () => handlers.cancel()
	target.addEventListener("keydown", onKeyDown, true)
	target.addEventListener("keyup", onKeyUp, true)
	target.addEventListener("pointerdown", onPointerDown, true)
	target.addEventListener("blur", onBlur)
	return () => {
		target.removeEventListener("keydown", onKeyDown, true)
		target.removeEventListener("keyup", onKeyUp, true)
		target.removeEventListener("pointerdown", onPointerDown, true)
		target.removeEventListener("blur", onBlur)
	}
}

const span = (document: Document, className: string, text?: string) => {
	const node = document.createElement("span")
	node.className = className
	if (text !== undefined) node.textContent = text
	return node
}

/** A key cap (the kit's `kbd`); `live` while it is held in the recorder. */
const cap = (document: Document, label: string, live: boolean) =>
	span(
		document,
		twJoin(
			"inline-flex h-5 min-w-5 items-center justify-center rounded border px-1 font-mono text-xs",
			live ? "border-primary/40 bg-primary/10 text-primary" : "border-border bg-secondary text-fg",
		),
		label,
	)

registerWebExtension(ShortcutRecorderExtension, (container, initial, send) => {
	const document = container.ownerDocument
	let props: Props = initial
	let stop: (() => void) | null = null

	const button = document.createElement("button")
	button.type = "button"
	container.replaceChildren(button)
	button.addEventListener("click", () => send("press", {}))

	const listen = () => {
		const window = document.defaultView
		if (!props.recording || stop !== null || window === null) return
		stop = listenForShortcut(
			window,
			props.platform,
			(node) => node instanceof Node && button.contains(node),
			{
				held: (modifiers) => send("held", { modifiers }),
				combo: (combo) => send("combo", { combo }),
				cancel: () => send("cancel", {}),
			},
		)
	}
	const unlisten = () => {
		stop?.()
		stop = null
	}

	const draw = () => {
		const { recording, caps, held, label } = props
		button.className = twJoin(
			"flex h-9 min-w-36 items-center justify-end gap-1 rounded-lg border px-2 outline-none transition-colors duration-150",
			"focus-visible:ring-2 focus-visible:ring-ring/40",
			recording
				? "border-primary bg-primary/5 ring-4 ring-primary/15"
				: "border-transparent hover:border-border hover:bg-secondary/50",
		)
		button.setAttribute("aria-label", label)
		if (recording) button.setAttribute("aria-pressed", "true")
		else button.removeAttribute("aria-pressed")
		if (recording) {
			const dot = span(document, "relative flex size-2")
			dot.append(
				span(
					document,
					"absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:hidden",
				),
				span(document, "relative inline-flex size-2 rounded-full bg-primary"),
			)
			const hint = span(document, "flex items-center gap-1.5 text-primary text-xs")
			hint.append(dot, held.length === 0 ? "Press a shortcut" : "Now a key")
			button.replaceChildren(...held.map((label) => cap(document, label, true)), hint)
		} else if (caps.length === 0) {
			button.replaceChildren(span(document, "text-muted-fg text-xs", "Not set"))
		} else {
			const keys = span(document, "flex items-center gap-1")
			keys.append(...caps.map((label) => cap(document, label, false)))
			button.replaceChildren(keys)
		}
	}

	draw()
	listen()
	return {
		update: (next) => {
			const platformChanged = next.platform !== props.platform
			props = next
			if (!props.recording || platformChanged) unlisten()
			listen()
			draw()
		},
		dispose: unlisten,
	}
})
