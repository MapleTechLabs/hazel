/** The shortcut recorder in Chromium, with the app's stylesheet: its pulse stays on its dot. */
import { ShortcutRecorderExtension } from "@hazel/shared-screens/my-settings/ShortcutRecorder"
import { makeWebExtensions } from "@hazel/ui/web/extensions"
import { Effect } from "effect"
import { afterEach, expect, it } from "vitest"
import "../styles.css"
import "@hazel/ui/tokens.css"
import { shortcutRecorderExtension } from "./shortcut-recorder-extension"

afterEach(() => document.body.replaceChildren())

it("pulses over its 8px dot, not over the row it is in", async () => {
	const extensions = await Effect.runPromise(makeWebExtensions([shortcutRecorderExtension]))
	const row = document.createElement("div")
	row.style.cssText = "position: relative; display: flex; justify-content: flex-end; height: 64px"
	const surface = document.createElement("div")
	row.append(surface)
	document.body.append(row)
	extensions.mount(
		surface,
		ShortcutRecorderExtension.name,
		{ label: "Palette", caps: [], recording: true, held: [], platform: "mac" },
		() => false,
	)
	const part = (name: string) => surface.querySelector<HTMLElement>(`[data-ts-part="${name}"]`)!
	const ping = part("dotPing")
	expect([ping.offsetParent, ping.offsetWidth, ping.offsetHeight]).toEqual([part("dot"), 8, 8])
	expect(getComputedStyle(ping).animationName).toBe("ping")
	extensions.dispose(surface)
})
