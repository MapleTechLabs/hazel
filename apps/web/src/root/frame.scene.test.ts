// @vitest-environment jsdom
// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { describe, expect, test } from "vitest"
import { ada, flagsOf, owner, shellSignedIn } from "../test/root-fixtures"
import { App, type Boot } from "./app"
import { TrackAssistantColumn } from "./assistant"
import { SIDEBAR_CONTAINER_CLASS, SIDEBAR_GAP_CLASS, SettleOnToggle, settleOnToggle } from "./frame"
import type { AppModel } from "./logic"

/** The shell's frame around every page: the nav rail, the phone's tab and top bars, and the paint marks. */

const boot: Boot = {
	...flagsOf(),
	isCreateChannelHintDismissed: false,
	aiPanel: { isOpen: false, width: null },
}

/** The root component's view of `model`; no end check, so its mounts may keep running. */
const frame = (model: AppModel) => HtmlScene.start(App, { route: model.route, boot }).given(model)
const onPhone = (path: string) => shellSignedIn(path, owner, { isMobile: true })

const navItem = (name: string) => HtmlLocator.role("link", { name })
const tabs = HtmlLocator.role("navigation", { name: "Tabs" })
const inTabs = (locator: Locator.Locator) => Locator.inside(tabs, locator)

describe("nav rail", () => {
	test("marks the section of the current route", () => {
		frame(shellSignedIn("/hazel/settings/team"))
			.expect(navItem("Settings"))
			.toHaveAttribute("aria-current", "page")
			.expect(navItem("Chat"))
			.toHaveAttribute("aria-current", false)
			.expect(navItem("Home"))
			.toHaveAttribute("aria-current", false)
	})

	test("an account settings page is in Settings too", () => {
		frame(shellSignedIn("/hazel/my-settings/keybinds"))
			.expect(navItem("Settings"))
			.toHaveAttribute("aria-current", "page")
			.expect(navItem("Chat"))
			.toHaveAttribute("aria-current", false)
	})

	// One tab stop per destination: the anchor is the link and carries the name, its tile is not one.
	test("each destination is one named link, and the logo says where it goes", () => {
		const tiles = Locator.attr("data-slot", "sidebar-item")
		frame(shellSignedIn("/hazel/chat"))
			.expect(navItem("Chat"))
			.toHaveAttribute("href", "/hazel/chat")
			.expect(tiles)
			.toHaveCount(5)
			.expect(
				Locator.inside(Locator.attr("data-slot", "sidebar-section-inner"), HtmlLocator.role("link")),
			)
			.toHaveCount(5)
			.expect(navItem("Hazel home"))
			.toHaveAttribute("href", "/")
	})
})

describe("the docked sidebar's first paint", () => {
	// Today's sidebar appears at its width: no width (or any) transition runs while the app loads.
	test("the dock loads unsettled: it settles at its first toggle", () => {
		const model = shellSignedIn("/hazel/settings/team")
		frame(model)
			.expect(Locator.attr("data-slot", "sidebar"))
			.toExist()
			.expect(Locator.attr("data-settled"))
			.toBeAbsent()
			.expectMount(SettleOnToggle())
	})

	test("the dock settles at its first toggle, in time for that toggle to animate", async () => {
		const dock = document.createElement("div")
		dock.setAttribute("data-state", "expanded")
		document.body.append(dock)
		const stop = settleOnToggle(dock)
		// Anything else changing on the dock while the app loads leaves it unsettled.
		dock.setAttribute("data-collapsible", "")
		await Promise.resolve()
		expect(dock.hasAttribute("data-settled")).toBe(false)
		dock.setAttribute("data-state", "collapsed")
		// A microtask: before the next style pass, so the toggle's own change transitions.
		await Promise.resolve()
		expect(dock.hasAttribute("data-settled")).toBe(true)
		stop()
		dock.remove()
	})

	test("a dock unmounted before any toggle never settles", async () => {
		const dock = document.createElement("div")
		dock.setAttribute("data-state", "expanded")
		const stop = settleOnToggle(dock)
		stop()
		dock.setAttribute("data-state", "collapsed")
		await Promise.resolve()
		expect(dock.hasAttribute("data-settled")).toBe(false)
	})

	test("every transition utility on the dock waits for data-settled", () => {
		const motion = /^(transition|duration-|ease-)/
		for (const className of [SIDEBAR_GAP_CLASS, SIDEBAR_CONTAINER_CLASS]) {
			const ungated = className
				.split(/\s+/)
				.filter((token) => motion.test(token.split(":").at(-1) ?? ""))
				.filter((token) => !token.startsWith("group-data-settled:"))
			expect(ungated).toEqual([])
		}
	})
})

describe("the last screen's paint", () => {
	// The host's sidebar marks itself loading inside this (`app/shell.scene.test.ts`).
	test("the shell is named for the signed-in user: a paint is only kept under its own user", () => {
		frame(shellSignedIn("/hazel/chat"))
			.expect(Locator.attr("data-paint", "shell"))
			.toHaveAttribute("data-paint-user", ada.id)
	})
})

describe("mobile", () => {
	test("a native section's top bar opens its own sidebar sheet; the tab bar has no Menu tab", () => {
		const model = onPhone("/hazel/customers")
		const s = frame(model)
			.expect(inTabs(HtmlLocator.role("button", { name: /Menu/ })))
			.toBeAbsent()
			.expectMount(TrackAssistantColumn())
			.click(HtmlLocator.role("button", { name: "Customers menu" }))
		// Customers' sheet is the shell's (`sections.ts`): no Command runs.
		expect(s.pending).toEqual([])
	})

	test("a settings page leads back to More, which lists every settings page", () => {
		frame(onPhone("/hazel/settings/integrations/linear"))
			// Settings is a row of More, not a tab.
			.expect(inTabs(navItem("Settings")))
			.toBeAbsent()
			.expect(HtmlLocator.role("link", { name: "Back" }))
			.toHaveAttribute("href", "/hazel/more")
			.expectMount(TrackAssistantColumn())
	})

	test("the DMs tab is the direct messages list", () => {
		frame(onPhone("/hazel/chat/dms"))
			.expect(inTabs(navItem("DMs")))
			.toHaveAttribute("aria-current", "page")
			.expect(inTabs(navItem("Home")))
			.toHaveAttribute("aria-current", false)
	})

	test("the Home tab is the chat list, and Members opens from it with a way back", () => {
		frame(onPhone("/hazel/chat"))
			.expect(inTabs(navItem("Home")))
			.toHaveAttribute("aria-current", "page")
		frame(onPhone("/hazel"))
			.expect(HtmlLocator.role("link", { name: "Back" }))
			.toHaveAttribute("href", "/hazel/chat")
			.expect(inTabs(navItem("Home")))
			.toHaveAttribute("aria-current", "page")
	})

	test("the bar is Slack's: Home, DMs, Activity, More, and a search button; Customers is under More", () => {
		frame(onPhone("/hazel/more"))
			.expect(inTabs(navItem("Customers")))
			.toBeAbsent()
			.expect(inTabs(navItem("More")))
			.toHaveAttribute("aria-current", "page")
			.expect(inTabs(navItem("More")))
			.toHaveAttribute("href", "/hazel/more")
			.expect(inTabs(HtmlLocator.role("button", { name: "Search" })))
			.toExist()
	})
})
