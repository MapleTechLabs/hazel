// @vitest-environment happy-dom
// Lane A5's message row: the parity pass's thread name, toolbar actions and run marks.
import { describe, expect, it, vi } from "vitest"
import { create } from "../../../primitives.ts"
import { callClock, callLength, callNames } from "../message.ts"

const drawn = async (row: unknown) => {
	const message = create(document, "ts:message")
	if (message === undefined) throw new Error("ts:message has no renderer")
	document.body.replaceChildren(message.outer)
	message.set("row", row as never)
	await new Promise((resolve) => setTimeout(resolve, 20))
	return message.outer
}

describe("ts:message on the web", () => {
	it("leads the thread card with its name and leaves selectText out of the toolbar", async () => {
		const node = await drawn({
			author: "Ada Lovelace",
			time: "14:05",
			body: [[0, ["Notes are up, ", [1, "@Grace", "u2"]]]],
			thread: {
				name: "Release notes",
				count: 4,
				author: "Grace",
				initials: "GH",
				preview: "Ok",
				time: "14:20",
			},
			actions: ["react", "copy", "selectText"],
		})
		const card = node.querySelector("[data-ts-part=thread]")
		expect(card?.querySelector("[data-ts-part=threadName]")?.textContent).toBe("Release notes")
		expect(card?.getAttribute("aria-label")).toBe("Open thread Release notes, 4 messages")
		const tools = [...node.querySelectorAll<HTMLElement>("[data-ts-part=tool]")].map(
			(tool) => tool.dataset.action,
		)
		expect(tools).toEqual(["react", "copy"])
		// Runs carry `data-ts-run`, what `popover.anchorTo` finds (`leaf-anchor-key`).
		expect(node.querySelector("[data-ts-part=mention]")?.getAttribute("data-ts-run")).toBe("1")
	})

	it("says why an author has a badge in its tooltip", async () => {
		const node = await drawn({
			author: "Grace Hopper",
			time: "14:05",
			body: [[0, ["Hi"]]],
			badges: [
				{ label: "Customer", tone: "accent", hint: "From another Slack workspace" },
				{ label: "APP", tone: "accent" },
			],
		})
		const badges = [...node.querySelectorAll<HTMLElement>("[data-ts=badge]")]
		expect(badges.map((badge) => [badge.textContent, badge.title])).toEqual([
			["Customer", "From another Slack workspace"],
			["APP", ""],
		])
	})

	it("draws a live call's card in place of its text, counting its time, with Join", async () => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] })
		try {
			vi.setSystemTime(new Date("2026-12-01T12:00:00Z"))
			const startedAt = Date.parse("2026-12-01T11:55:30Z")
			const message = create(document, "ts:message")
			if (message === undefined) throw new Error("ts:message has no renderer")
			document.body.replaceChildren(message.outer)
			const pressed: Array<string> = []
			message.events = {
				handlers: { pressCall: {} },
				dispatch: (event: string) => {
					pressed.push(event)
					return true
				},
			}
			message.set("row", {
				author: "Ada Lovelace",
				time: "11:55",
				body: [[0, ["Call in progress"]]],
				call: {
					live: true,
					startedAt,
					people: [
						{ name: "Ada Lovelace", initials: "AL" },
						{ name: "Grace Hopper", initials: "GH" },
						{ name: "Alan Turing", initials: "AT" },
					],
					button: "join",
				},
			} as never)
			await vi.advanceTimersByTimeAsync(20)
			const node = message.outer
			const card = node.querySelector<HTMLElement>("[data-ts-part=call]")
			expect(card?.dataset.live).toBe("")
			expect(node.querySelector("[data-ts-part=text]")).toBeNull()
			expect(card?.querySelector("[data-ts-part=callTitle]")?.textContent).toBe("Call in progress")
			expect(card?.querySelector("[data-ts-part=callNames]")?.textContent).toBe(
				"Ada Lovelace, Grace Hopper and 1 other",
			)
			const time = () => card?.querySelector("[data-ts-part=callTime]")?.textContent
			expect(time()).toBe("4:30")
			await vi.advanceTimersByTimeAsync(2000)
			expect(time()).toBe("4:32")
			card?.querySelector<HTMLButtonElement>("[data-ts-part=callButton]")?.click()
			expect(pressed).toEqual(["pressCall"])
		} finally {
			vi.useRealTimers()
		}
	})

	it("an ended call says how long it lasted and offers nothing", async () => {
		const node = await drawn({
			author: "Ada Lovelace",
			time: "11:00",
			body: [[0, ["Call ended · 23 min"]]],
			call: {
				live: false,
				startedAt: 0,
				endedAt: 23 * 60_000 + 10_000,
				people: [{ name: "Ada Lovelace", initials: "AL" }],
			},
		})
		const card = node.querySelector<HTMLElement>("[data-ts-part=call]")
		expect(card?.dataset.live).toBeUndefined()
		expect(card?.querySelector("[data-ts-part=callTitle]")?.textContent).toBe("Call ended")
		expect(card?.querySelector("[data-ts-part=callTime]")?.textContent).toBe("23 min")
		expect(card?.querySelector("[data-ts-part=callButton]")).toBeNull()
	})

	it("words a call's time and people", () => {
		expect(callClock(65_000)).toBe("1:05")
		expect(callClock(3_725_000)).toBe("1:02:05")
		expect(callLength(30_000)).toBe("Under a minute")
		expect(callLength(65 * 60_000)).toBe("1 h 5 min")
		expect(callLength(120 * 60_000)).toBe("2 h")
		expect(callNames([{ name: "Ada" }, { name: "Grace" }])).toBe("Ada and Grace")
		expect(callNames([{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }])).toBe(
			"A, B and 2 others",
		)
	})
})
