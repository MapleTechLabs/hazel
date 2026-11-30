// @vitest-environment jsdom
import { Effect, Fiber, Stream } from "effect"
import { describe, expect, test } from "vitest"
import { appKeymap } from "~/lib/keybindings/app-keymap"
import { combo } from "~/lib/keybindings/key-combo"
import { layoutHotkeys, layoutKeysOf } from "../overlay/hotkeys"
import { listenForShortcut } from "./shortcut-recorder-extension"

/** The recorder from real `keydown`s: it takes every press before the app's own hotkeys see it. */

type Recorded =
	| { readonly _tag: "held"; readonly modifiers: ReadonlyArray<string> }
	| { readonly _tag: "combo"; readonly combo: string }
	| { readonly _tag: "cancel" }

const record = (act: (press: (init: KeyboardEventInit) => KeyboardEvent) => void) => {
	const recorded: Array<Recorded> = []
	const stop = listenForShortcut(window, "linux", () => false, {
		held: (modifiers) => recorded.push({ _tag: "held", modifiers }),
		combo: (key) => recorded.push({ _tag: "combo", combo: key }),
		cancel: () => recorded.push({ _tag: "cancel" }),
	})
	act((init) => {
		const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })
		document.body.dispatchEvent(event)
		return event
	})
	stop()
	return recorded
}

const ctrl = (init: KeyboardEventInit): KeyboardEventInit => ({ ...init, ctrlKey: true })

describe("shortcut recorder", () => {
	test("a modifier alone shows as held; the key lands as a Mod combo", () => {
		expect(
			record((press) => {
				press({ key: "Control", ctrlKey: true })
				press(ctrl({ key: "j" }))
			}),
		).toEqual([
			{ _tag: "held", modifiers: ["Mod"] },
			{ _tag: "combo", combo: combo("Mod+J") },
		])
	})

	test("Escape alone cancels; Shift+Escape is a key like any other", () => {
		expect(
			record((press) => {
				press({ key: "Escape" })
				press({ key: "Escape", shiftKey: true })
			}),
		).toEqual([{ _tag: "cancel" }, { _tag: "combo", combo: combo("Shift+Escape") }])
	})

	test("a press outside the recorder cancels", () => {
		const recorded = record(() => {
			document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }))
		})
		expect(recorded).toEqual([{ _tag: "cancel" }])
	})

	test("while recording, the app's hotkeys never see the press", async () => {
		const fromHotkeys: Array<string> = []
		const hotkeys = Effect.runFork(
			Stream.runForEach(
				layoutHotkeys((id) => id, layoutKeysOf(appKeymap.defaults)),
				(id) => Effect.sync(() => fromHotkeys.push(id)),
			),
		)
		await new Promise((resolve) => setTimeout(resolve, 0))
		const recorded = record((press) => {
			expect(press(ctrl({ key: "k" })).defaultPrevented).toBe(true)
		})
		await Effect.runPromise(Fiber.interrupt(hotkeys))
		expect(recorded).toEqual([{ _tag: "combo", combo: combo("Mod+K") }])
		expect(fromHotkeys).toEqual([])
	})
})
