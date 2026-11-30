// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The call's full view in the real shell (`test/real-shell.ts`), on a wide screen. What a fixture
 * of the view cannot show: that the sidebar's own-call row opens it, where the shell puts it, that
 * the page under it is out of reach, and that the shell's routes close it.
 */
import { describe, expect, it } from "vitest"
import {
	currentUser,
	escape,
	generalChannelId,
	inBrowser,
	join,
	otherChannel as other,
	person,
	picture,
	pressRow,
	script,
	settle,
	shoot,
	sidebar,
	stage,
	start,
	tiles,
	until,
	useRealShell,
} from "../test/real-shell"

useRealShell()

describe.runIf(inBrowser)("the call's full view in the real shell", () => {
	const ada = person(currentUser.id, "Ada Lovelace", { isSelf: true })
	const grace = person("grace", "Grace Hopper", { isSpeaking: true })

	it(
		"opens from the sidebar's own-call row, over the page, and every way out puts it back",
		{ timeout: 90_000 },
		async () => {
			if (other === undefined) throw new Error("the fixture has no second public channel")
			await start(`/hazel/chat/${other.id}`, { phone: false })
			const page = `/hazel/chat/${other.id}`
			expect(location.pathname).toBe(page)
			expect(stage()).toBeNull()

			await join([
				{ ...ada, cameraTrack: picture("#364fc7", "#5f3dc4", "Ada") },
				{
					...grace,
					cameraTrack: picture("#2b8a3e", "#0b7285", "Grace"),
					screenTrack: picture("#212529", "#343a40", "Quarterly plan", 1280, 800),
				},
				person("linus", "Linus Torvalds", { isMuted: true }),
			])
			// Joining opened nothing and went nowhere.
			expect(stage()).toBeNull()
			expect(location.pathname).toBe(page)

			// THE ROW: the call the user is in opens in full, and the page stays where it was.
			const opener = await pressRow("in a call")
			const view = await until("the call view", stage)
			expect(location.pathname).toBe(page)
			expect(view.getAttribute("aria-label")).toBe("Call in general")

			// Where the shell puts it: the main column's whole box, beside the dock.
			const inset = document.querySelector<HTMLElement>("[data-slot=sidebar-inset]")
			const dock = sidebar()?.getBoundingClientRect()
			const box = view.getBoundingClientRect()
			const column = inset?.getBoundingClientRect()
			if (inset == null || dock === undefined || column === undefined) throw new Error("no shell frame")
			expect(inset.contains(view)).toBe(true)
			expect(box.left).toBeGreaterThanOrEqual(dock.right - 1)
			expect([box.left, box.top, box.width, box.height].map(Math.round)).toEqual(
				[column.left, column.top, column.width, column.height].map(Math.round),
			)
			expect(Math.round(box.height)).toBe(window.innerHeight)
			// The sidebar is still there and still usable; the page under the view is out of reach.
			expect(getComputedStyle(sidebar() ?? document.body).visibility).toBe("visible")
			const under = Array.from(inset.children).filter((child) => !child.contains(view))
			expect(under.length).toBeGreaterThan(0)
			for (const child of under) expect(getComputedStyle(child).visibility).toBe("hidden")
			// Nothing of the page shows through or takes a press: the view is the top element there.
			const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
			expect(view.contains(top)).toBe(true)

			// What it draws: the share large, everyone in the strip, pictures playing.
			expect(view.dataset.layout).toBe("spotlight")
			expect(tiles("tiles")).toEqual(["Grace Hopper's screen"])
			expect(tiles("strip")).toEqual([
				"Ada Lovelace (you), Listening",
				"Grace Hopper, Speaking",
				"Linus Torvalds, Muted",
			])
			const videos = Array.from(view.querySelectorAll("video"))
			expect(videos).toHaveLength(3)
			await until("the pictures to play", () => videos.every((video) => video.videoWidth > 0))
			// The view took the focus.
			expect(document.activeElement).toBe(view)
			await shoot("shell-stage-share")

			// MINIMISE: back to the page, the call goes on, the focus goes back to the row.
			view.querySelector<HTMLButtonElement>('button[aria-label="Back to chat"]')?.click()
			await settle(150)
			expect(stage()).toBeNull()
			expect(script.sessions).toBe(1)
			expect(document.querySelector("[data-slot=sidebar-voice] [data-hz=button]")).not.toBeNull()
			for (const child of Array.from(inset.children))
				if (child.getAttribute("data-slot") !== "voice-stage")
					expect(getComputedStyle(child).visibility).toBe("visible")
			expect(document.activeElement).toBe(opener)

			// ESCAPE: the same, from the keyboard.
			await pressRow("in a call")
			await until("the call view again", stage)
			await escape()
			expect(stage()).toBeNull()
			expect(document.activeElement).toBe(opener)
			expect(location.pathname).toBe(page)

			// THE PANEL: its button opens the view and is then the way back.
			const panelButton = (name: string) =>
				document.querySelector<HTMLButtonElement>(
					`[data-slot=sidebar-voice] button[aria-label="${name}"]`,
				)
			panelButton("Open call")?.click()
			await until("the view from the panel", stage)
			panelButton("Back to chat")?.click()
			await settle(150)
			expect(stage()).toBeNull()

			// A ROUTE: a channel pressed in the sidebar while the view is open is where the app goes.
			await pressRow("in a call")
			await until("the call view once more", stage)
			await pressRow("general")
			await until("the route to change", () => location.pathname === `/hazel/chat/${generalChannelId}`)
			await until("the view to give way", () => stage() === null)
			// The call is still on, in the panel, and the row opens it again from the new page.
			expect(script.sessions).toBe(1)
			expect(panelButton("Open call")).not.toBeNull()
			await pressRow("in a call")
			await until("the view on the new page", stage)
			expect(location.pathname).toBe(`/hazel/chat/${generalChannelId}`)

			// Leaving from the view ends the call and the view with it.
			stage()?.querySelector<HTMLButtonElement>('button[aria-label="Leave call"]')?.click()
			await until("the call to end", () => stage() === null && panelButton("Open call") === null)
		},
	)
})
