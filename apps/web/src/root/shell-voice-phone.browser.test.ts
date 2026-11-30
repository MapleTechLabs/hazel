// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/** The call's full view in the real shell (`test/real-shell.ts`), on a phone: the whole screen. */
import { describe, expect, it } from "vitest"
import {
	AppRequest,
	currentUser,
	generalChannelId,
	inBrowser,
	person,
	picture,
	pressRow,
	publish,
	script,
	shoot,
	stage,
	start,
	tiles,
	until,
	useRealShell,
} from "../test/real-shell"

useRealShell()

describe.runIf(inBrowser)("the call's full view in the real shell, on a phone", () => {
	const ada = person(currentUser.id, "Ada Lovelace", { isSelf: true })
	const grace = person("grace", "Grace Hopper", { isSpeaking: true })

	it("on a phone it is the whole screen, over the shell's bars", { timeout: 90_000 }, async () => {
		await start("/hazel/chat", { phone: true, dark: true })
		const before = script.sessions
		// A phone joins from the channel's header; here the request it sends.
		publish({
			_tag: "AppRequest",
			request: AppRequest.JoinVoice({ channelId: generalChannelId, name: "general" }),
		})
		await until("the session to start", () => script.sessions > before)
		script.emit({
			_tag: "Connected",
			peers: [
				{ ...ada, cameraTrack: picture("#364fc7", "#5f3dc4", "Ada") },
				{ ...grace, cameraTrack: picture("#2b8a3e", "#0b7285", "Grace") },
				person("linus", "Linus Torvalds", { isMuted: true }),
			],
		})
		const bar = (name: string) =>
			Array.from(document.querySelectorAll<HTMLButtonElement>(`button[aria-label="${name}"]`)).find(
				(button) => stage()?.contains(button) !== true,
			)
		await until("the phone's call bar", () => bar("Open call"))

		// The Home list's own-call row opens the view, as the dock's does.
		await pressRow("in a call")
		const view = await until("the call view", stage)
		expect(location.pathname).toBe("/hazel/chat")
		const box = view.getBoundingClientRect()
		expect([box.left, box.top, box.width, box.height].map(Math.round)).toEqual([
			0,
			0,
			window.innerWidth,
			window.innerHeight,
		])
		// Over everything of the shell: its bar, its page and its tab bar are out of reach.
		const shell = document.getElementById("app")
		const column = shell?.firstElementChild
		expect(column == null ? "" : getComputedStyle(column).visibility).toBe("hidden")
		for (const [x, y] of [
			[20, 20],
			[window.innerWidth / 2, window.innerHeight / 2],
			[window.innerWidth / 2, window.innerHeight - 8],
		] as const)
			expect(view.contains(document.elementFromPoint(x, y))).toBe(true)
		expect(tiles("tiles")).toEqual([
			"Ada Lovelace (you), Listening",
			"Grace Hopper, Speaking",
			"Linus Torvalds, Muted",
		])
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
		await shoot("shell-phone-stage")

		view.querySelector<HTMLButtonElement>('button[aria-label="Back to chat"]')?.click()
		await until("the view to go", () => stage() === null)
		expect(column == null ? "" : getComputedStyle(column).visibility).toBe("visible")
		expect(bar("Open call")).not.toBeUndefined()
		// The bar opens it again, and the tab bar's other tab is a route that closes it.
		bar("Open call")?.click()
		await until("the view from the bar", stage)
		history.pushState(null, "", `/hazel/chat/${generalChannelId}`)
		dispatchEvent(new PopStateEvent("popstate"))
		await until("the view to give way to the route", () => stage() === null)
	})
})
