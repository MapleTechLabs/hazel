// @vitest-environment happy-dom
// Lane A5: a redraw keeps focus on the control that caused it (`holdFocus`), and hover stays off touch.
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { createEngine, hazelAppStyles, hazelTokens, toHex } from "../../../../style/index.ts"
import { create, type Primitive } from "../../../primitives.ts"
import { chatCss } from "../styles.ts"

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

const mount = async (tag: string, props: Readonly<Record<string, unknown>>) => {
	const primitive = create(document, `ts:${tag}`) as Primitive
	const fired: Array<string> = []
	primitive.events = {
		handlers: { action: "action" },
		dispatch: (event, _handler, payload) => {
			fired.push(`${event} ${JSON.stringify(payload)}`)
			return true
		},
	}
	document.body.replaceChildren(primitive.outer)
	for (const [name, value] of Object.entries(props)) primitive.set(name, value as never)
	await settle()
	const find = (selector: string) => primitive.outer.querySelector<HTMLElement>(selector)
	return { node: primitive.outer, set: primitive.set, find, fired }
}

const reactions = (mine: boolean) => [
	{ emoji: "👍", count: mine ? 2 : 1, mine, who: { names: ["Ada"], others: 0 } },
	{ emoji: "🎉", count: 1, mine: false },
]

const row = (mine: boolean) => ({
	author: "Ada Lovelace",
	time: "10:02",
	body: [[0, ["Shipped."]]],
	reactions: reactions(mine),
	quick: ["👍"],
	actions: ["react", "reply", "copy"],
})

describe("ts:message focus across a redraw", () => {
	it("returns focus to the toggled reaction's new pill", async () => {
		const { set, find } = await mount("message", { row: row(false) })
		const pill = find('[data-ts-part=reaction][data-emoji="👍"]')
		pill?.focus()
		expect(document.activeElement).toBe(pill)
		set("row", row(true) as never)
		await settle()
		const next = find('[data-ts-part=reaction][data-emoji="👍"]')
		expect(next).not.toBe(pill)
		expect(next?.hasAttribute("data-mine")).toBe(true)
		expect(document.activeElement).toBe(next)
	})

	it("returns focus to the same toolbar tool", async () => {
		const { set, find } = await mount("message", { row: row(false) })
		const tool = find("[data-ts-part=tool][data-action=reply]")
		tool?.focus()
		set("pinned", true)
		await settle()
		const next = find("[data-ts-part=tool][data-action=reply]")
		expect(next).not.toBe(tool)
		expect(document.activeElement).toBe(next)
	})

	it("falls back to the row when the focused control is gone", async () => {
		const { node, set, find } = await mount("message", { row: row(false) })
		find('[data-ts-part=reaction][data-emoji="🎉"]')?.focus()
		set("row", { ...row(false), reactions: reactions(false).slice(0, 1) } as never)
		await settle()
		expect(document.activeElement).toBe(node)
	})

	it("leaves focus alone when it is outside the row", async () => {
		const { set } = await mount("message", { row: row(false) })
		const field = document.createElement("input")
		document.body.append(field)
		field.focus()
		set("row", row(true) as never)
		await settle()
		expect(document.activeElement).toBe(field)
	})
})

describe("ts:reactionBar focus across a redraw", () => {
	it("returns focus to the toggled pill, else to the bar's last pill", async () => {
		const { set, find } = await mount("reactionBar", { reactions: reactions(false), addable: true })
		const pill = find('[data-ts-part=reaction][data-emoji="🎉"]')
		pill?.focus()
		set("reactions", [reactions(false)[0], { emoji: "🎉", count: 2, mine: true }] as never)
		await settle()
		const next = find('[data-ts-part=reaction][data-emoji="🎉"]')
		expect(next).not.toBe(pill)
		expect(document.activeElement).toBe(next)
		set("reactions", reactions(false).slice(0, 1) as never)
		await settle()
		expect(document.activeElement).toBe(find("[data-ts-part=addReaction]"))
	})
})

describe("ts:message focus from a tap", () => {
	const tap = (target: Element, pointerType = "touch") =>
		target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerType }))

	it("focuses the row when its text is tapped", async () => {
		const { node, find } = await mount("message", { row: row(false) })
		tap(find("[data-ts-part=text]")!)
		expect(document.activeElement).toBe(node)
	})

	it("leaves a mouse's focus to the browser", async () => {
		const { node, find } = await mount("message", { row: row(false) })
		tap(find("[data-ts-part=text]")!, "mouse")
		expect(document.activeElement).not.toBe(node)
	})

	it("leaves a tapped control its own focus", async () => {
		const { node, find } = await mount("message", { row: row(false) })
		tap(find('[data-ts-part=reaction][data-emoji="👍"]')!)
		expect(document.activeElement).not.toBe(node)
		// Focus already in the row stays where it is.
		const tool = find("[data-ts-part=tool][data-action=reply]")
		tool?.focus()
		tap(find("[data-ts-part=text]")!)
		expect(document.activeElement).toBe(tool)
	})

	it("drops that tap's click on a tool it has just shown, and no later one", async () => {
		const { find, fired } = await mount("message", { row: row(false) })
		const tool = find("[data-ts-part=tool][data-action=reply]")!
		tap(find("[data-ts-part=text]")!)
		tool.click()
		expect(fired).toEqual([])
		tool.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }))
		tool.click()
		expect(fired).toEqual(['action {"action":"reply"}'])
	})

	it("lets the tap's own click through when it lands off the toolbar", async () => {
		const { find, fired } = await mount("message", { row: row(false) })
		const text = find("[data-ts-part=text]")!
		tap(text)
		text.click()
		find("[data-ts-part=tool][data-action=reply]")!.click()
		expect(fired).toEqual(['action {"action":"reply"}'])
	})

	it("leaves a text selection alone", async () => {
		const { node, find } = await mount("message", { row: row(false) })
		const text = find("[data-ts-part=text]")!
		document.getSelection()?.selectAllChildren(text)
		expect(document.getSelection()?.isCollapsed).toBe(false)
		tap(text)
		expect(document.activeElement).not.toBe(node)
		document.getSelection()?.removeAllRanges()
	})
})

describe("the chat stylesheet", () => {
	it("keeps every :hover rule under (hover: hover)", () => {
		const hover = /@media \(hover: hover\) \{\n[^\n]*:hover[^\n]* \{\n[^\n]*\n\}\n\}/g
		expect(chatCss.match(hover)?.length).toBeGreaterThan(10)
		expect(chatCss.replace(hover, "")).not.toContain(":hover")
	})

	it("reveals the toolbar and gutter time on keyboard focus, not on the focus a click leaves", () => {
		expect(chatCss).not.toContain('[data-ts="message"]:is(:hover')
		expect(chatCss).toContain(
			'[data-ts="message"]:is(:focus-visible, :has(:focus-visible), [data-more-open]) > [data-ts-part="toolbar"]',
		)
		expect(chatCss).toContain(
			'[data-ts="message"]:is(:focus-visible, :has(:focus-visible)) [data-ts-part="gutterTime"]',
		)
	})

	/** The rules under each `@media <query>` block, a block a line. */
	const under = (query: string) =>
		chatCss
			.split("\n")
			.filter((_, at, lines) => lines[at - 1] === `@media ${query} {`)
			.join("\n")

	it("reveals them on touch from the focus a tap leaves, and only there", () => {
		const touch = under("(hover: none)")
		expect(touch).toContain(
			'[data-ts="message"]:focus-within > [data-ts-part="toolbar"] { opacity: 1; pointer-events: auto; }',
		)
		expect(touch).toContain(
			'[data-ts="message"]:focus-within [data-ts-part="gutterTime"] { opacity: 1; }',
		)
		expect(chatCss.split('[data-ts="message"]:focus-within')).toHaveLength(3)
	})

	it("always shows a files tile's download where nothing hovers", () => {
		expect(under("(hover: none), (width < 48rem)")).toContain(
			'[data-ts="attachmentGrid"] [data-ts-part="tileActions"] { opacity: 1;',
		)
	})

	it("gives the code copy button a finger's target", () => {
		const coarse = under("(pointer: coarse)")
		expect(coarse).toContain('[data-ts="message"] [data-ts-part="copyCode"] { position: relative; }')
		expect(coarse).toContain(
			'[data-ts="message"] [data-ts-part="copyCode"]::before { content: ""; position: absolute; inset: calc(var(--ts-space-2_5) * -1); }',
		)
	})

	it("rings a keyboard-focused row in the focus colour", () => {
		const engine = createEngine(hazelTokens)
		const focused = engine.resolve(hazelAppStyles.message(), { states: ["focusVisible"] })
		expect(focused.focusRing?.width).toBe(2)
		expect(focused.focusRing?.offset).toBe(-2)
		expect(toHex(focused.focusRing!.color)).toBe(
			toHex(engine.resolveColor(hazelTokens.color.ring, { colorScheme: "light" })),
		)
	})
})
