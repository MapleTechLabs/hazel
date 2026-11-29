// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { describe, expect, test } from "vitest"
import { SetKeybindings } from "../../../app/requests"
import { appKeymap } from "../../../lib/keybindings/app-keymap"
import { combo } from "../../../lib/keybindings/key-combo"
import type { Overrides } from "../../../lib/keybindings/keymap"
import { button, byProp, typed } from "../../../modals/test-support"
import { KeybindsPage, matches } from "./KeybindsPage"

/** Keybinds: a press records a key, which goes to the app as the whole overrides. */

const start = (overrides: Overrides = {}) => Scene.start(KeybindsPage, { overrides, platform: "linux" })
/** An action's `ShortcutRecorder` (its props travel as `args`). */
const recorder = (label: string): Locator.Locator => ({
	description: `<hz:ext ShortcutRecorder ${label}>`,
	all: (root) =>
		Locator.all(root, Locator.tag("hz:ext")).filter(
			(node) =>
				String(
					(node.props?.["args"] as { readonly label?: string } | undefined)?.label ?? "",
				).startsWith(`${label}:`) ||
				String(
					(node.props?.["args"] as { readonly label?: string } | undefined)?.label ?? "",
				).includes(` for ${label}.`),
		),
})
const recording = (s: ReturnType<typeof start>, label: string) =>
	(s.get(recorder(label)).props?.["args"] as { readonly recording: boolean }).recording

describe("keybinds page", () => {
	test("a recorded key goes to the app; a second press stops recording", () => {
		const s = start().fire(recorder("Open Inbox"), "press", {})
		expect(recording(s, "Open Inbox")).toBe(true)
		s.fire(recorder("Open Inbox"), "combo", { combo: combo("Mod+Shift+J") })
			.expectExact(SetKeybindings.make({ overrides: { "inbox.open": combo("Mod+Shift+J") } }))
			.resolve(SetKeybindings, Component.noop)
		expect(recording(s, "Open Inbox")).toBe(false)
	})

	test("a key that types is refused with a notice, and recording goes on", () => {
		const s = start()
			.fire(recorder("Open Inbox"), "press", {})
			.fire(recorder("Open Inbox"), "combo", { combo: combo("Shift+J") })
			.expectNone()
			.expect(byProp("text", "tone", "warning"))
			.toExist()
		expect(recording(s, "Open Inbox")).toBe(true)
		s.fire(recorder("Open Inbox"), "cancel", {})
			.expect(byProp("text", "tone", "warning"))
			.toBeAbsent()
	})

	test("Reset all clears every override", () => {
		start({ "inbox.open": combo("Mod+Shift+J") })
			.fire(button("Reset all"), "press")
			.expectExact(SetKeybindings.make({ overrides: {} }))
			.resolve(SetKeybindings, Component.noop)
	})

	test("search matches words and key names, one-letter words only keys", () => {
		const keys = appKeymap.resolve({}, "linux")
		const inbox = appKeymap.byId["inbox.open"]
		expect(matches(inbox, "inbox", keys, "linux")).toBe(true)
		expect(matches(inbox, "zzz", keys, "linux")).toBe(false)
		start()
			.fire(byProp("searchField", "placeholder", "Search shortcuts"), "change", typed("zzzz"))
			.expect(byProp("emptyState", "title", "No shortcuts match “zzzz”."))
			.toExist()
	})
})
