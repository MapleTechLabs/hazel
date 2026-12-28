/**
 * The `ShortcutRecorder` extension on the web: the keybind button and recorder. The button shows the key's
 * caps; while recording it shows the modifiers held and a pulsing dot, and every key press is caught on the
 * window before anything else (the app's own hotkeys, the browser's), so ⌘K records ⌘K instead of opening the
 * palette.
 */
import {
	comboOfPress,
	heldModifiers,
	type KeyCombo,
	MODIFIER_ORDER,
	type Platform,
} from "@hazel/shared-screens/lib/keybindings/key-combo"
import { type Modifiers, ShortcutRecorderExtension } from "@hazel/shared-screens/my-settings/ShortcutRecorder"
import { hazelAppStyles } from "@hazel/ui/style/index"
import { webExtension } from "@hazel/ui/web/extensions"
import { applyWebStyle } from "@hazel/ui/web/style"
import { Option } from "effect"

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

const partSpan = (document: Document, name: string, text?: string) => {
	const node = document.createElement("span")
	node.dataset.tsPart = name
	if (text !== undefined) node.textContent = text
	return node
}

/** A key cap (`hazelAppStyles.shortcutCap`); `live` while it is held in the recorder. */
const cap = (document: Document, label: string, live: boolean) => {
	const node = document.createElement("span")
	applyWebStyle(node, hazelAppStyles.shortcutCap({ emphasized: live }))
	if (live) node.dataset.emphasized = ""
	node.textContent = label
	return node
}

export const shortcutRecorderExtension = webExtension(
	ShortcutRecorderExtension,
	(container, initial, send) => {
		const document = container.ownerDocument
		let props: Props = initial
		let stop: (() => void) | null = null

		const button = document.createElement("button")
		button.type = "button"
		button.dataset.tsPart = "button"
		applyWebStyle(button, hazelAppStyles.shortcutRecorderButton)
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
			button.toggleAttribute("data-selected", recording)
			button.setAttribute("aria-label", label)
			if (recording) button.setAttribute("aria-pressed", "true")
			else button.removeAttribute("aria-pressed")
			if (recording) {
				const dot = partSpan(document, "dot")
				applyWebStyle(dot, hazelAppStyles.shortcutRecorderDot)
				// What the ping pins to.
				dot.classList.add("relative")
				const ping = partSpan(document, "dotPing")
				applyWebStyle(ping, hazelAppStyles.shortcutRecorderDotPing)
				ping.classList.add("animate-ping", "motion-reduce:hidden")
				const core = partSpan(document, "dotCore")
				applyWebStyle(core, hazelAppStyles.shortcutRecorderDotCore)
				dot.append(ping, core)
				const hint = partSpan(document, "hint")
				applyWebStyle(hint, hazelAppStyles.shortcutRecorderHint)
				hint.append(dot, held.length === 0 ? "Press a shortcut" : "Now a key")
				button.replaceChildren(...held.map((label) => cap(document, label, true)), hint)
			} else if (caps.length === 0) {
				const empty = partSpan(document, "empty", "Not set")
				applyWebStyle(empty, hazelAppStyles.shortcutRecorderEmpty)
				button.replaceChildren(empty)
			} else {
				const keys = partSpan(document, "keys")
				applyWebStyle(keys, hazelAppStyles.shortcutRecorderKeys)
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
	},
)
