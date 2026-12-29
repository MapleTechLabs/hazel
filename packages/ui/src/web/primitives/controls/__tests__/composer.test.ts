// @vitest-environment happy-dom
/** Lane A2 (W12a): the composer's suggestions, context bar, `editLast` and `cancelContext`. */
import { describe, expect, it } from "vitest"
import { hazelAppStyles, hazelTokens, StyleEngine, toHex } from "../../../../style/index.ts"
import type { Plain, Primitive } from "../../define.ts"
import { primitive as composer } from "../composer.ts"
import { editorOf } from "../composer/editor.ts"

const mount = (props: Readonly<Record<string, Plain>>, on: ReadonlyArray<string>) => {
	const made: Primitive = composer.create({
		document,
		tag: "ts:composer",
		outer: (tagName) => {
			const node = document.createElement(tagName)
			node.dataset.ts = "composer"
			return node
		},
		self: (node, set) => ({ tag: "ts:composer", outer: node, content: node, set, events: undefined }),
	})
	const fired: Array<readonly [string, Plain]> = []
	made.events = {
		handlers: Object.fromEntries(on.map((name) => [name, name])),
		dispatch: (event, _handler, payload) => {
			fired.push([event, payload])
			return true
		},
	}
	for (const [name, value] of Object.entries(props)) made.set(name, value)
	document.body.append(made.outer)
	const part = (name: string) => made.outer.querySelector<HTMLElement>(`[data-ts-part=${name}]`)
	return { node: made.outer, fired, set: made.set, part }
}

const key = (target: Element, init: KeyboardEventInit) => {
	const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })
	target.dispatchEvent(event)
	return event
}

/** The renderer's own stylesheet (`composer-styles.ts`), and one rule's body in it. */
const rendererCss = () => document.querySelector('style[data-ts-renderer="composer"]')?.textContent ?? ""
const rule = (selector: string) => {
	const css = `\n${rendererCss()}`
	const at = css.indexOf(`\n${selector} {`)
	return at < 0 ? undefined : css.slice(at, css.indexOf(" }", at))
}

const people = [
	{
		id: "u1",
		label: "Maya Chen",
		description: "Design",
		group: "Members",
		face: { name: "Maya Chen", initials: "MC", presence: "online" },
	},
	{
		id: "u2",
		label: "Leo Park",
		group: "Members",
		face: { name: "Leo Park", initials: "LP" },
		mark: "slack",
	},
	{ id: "here", label: "@here", description: "Notify everyone online", group: "Groups", icon: "users" },
] as const

describe("ts:composer suggestions", () => {
	it("draws a listbox of grouped options with the active one selected, and reports presses", () => {
		const { fired, set, part, node } = mount({ suggestions: people, activeSuggestion: "u2" }, [
			"pressSuggestion",
		])
		const panel = part("suggestions")!
		const area = part("input")!
		expect(panel.hidden).toBe(false)
		expect(panel.getAttribute("role")).toBe("listbox")
		expect(area.getAttribute("aria-controls")).toBe(panel.id)
		const options = [...node.querySelectorAll<HTMLElement>("[role=option]")]
		expect(options.map((row) => row.textContent)).toEqual([
			"MMaya ChenDesign",
			"LLeo Park",
			"@hereNotify everyone online",
		])
		expect(
			[...node.querySelectorAll("[data-ts-part=suggestionGroup]")].map(
				(heading) => heading.textContent,
			),
		).toEqual(["Members", "Groups"])
		expect(options.map((row) => row.getAttribute("aria-selected"))).toEqual(["false", "true", "false"])
		expect(area.getAttribute("aria-activedescendant")).toBe(options[1]!.id)
		expect(node.querySelector("[data-ts-part=suggestionPresence]")?.getAttribute("data-presence")).toBe(
			"online",
		)
		expect(node.querySelector("[data-ts-part=suggestionMark]")?.getAttribute("data-mark")).toBe("slack")

		set("activeSuggestion", "here")
		expect(options[2]!.getAttribute("aria-selected")).toBe("true")
		const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true })
		options[0]!.querySelector("[data-ts-part=suggestionLabel]")!.dispatchEvent(press)
		expect(press.defaultPrevented).toBe(true)
		;(options[0]!.querySelector("[data-ts-part=suggestionLabel]") as HTMLElement).click()
		expect(fired).toEqual([["pressSuggestion", { id: "u1" }]])

		set("suggestions", [])
		expect(panel.hidden).toBe(true)
		expect(area.hasAttribute("aria-activedescendant")).toBe(false)
		expect(area.hasAttribute("aria-controls")).toBe(false)
	})

	it("draws emoji glyphs and custom emoji images, and today's command rows under `/`", () => {
		const { part, node, set } = mount({}, ["trigger"])
		set("suggestions", [
			{ id: "tada", label: ":tada:", emoji: "🎉" },
			{ id: "party", label: ":party:", emoji: "https://cdn.example/party.png" },
		])
		expect(node.querySelector("span[data-ts-part=suggestionEmoji]")?.textContent).toBe("🎉")
		expect(node.querySelector("img[data-ts-part=suggestionEmoji]")?.getAttribute("src")).toBe(
			"https://cdn.example/party.png",
		)
		const view = editorOf(part("input")!)!
		view.someProp("handleTextInput", (handle) => handle(view, 1, 1, "/", () => view.state.tr))
		expect(part("suggestions")!.dataset.trigger).toBe("/")
	})

	it("fills a hovered row with a wash, and cuts dots and marks from the panel's own fill", () => {
		// `muted` is darker than the dark `overlay` panel: a wash reads on both themes.
		const engine = StyleEngine.make(hazelTokens)
		const hovered = engine.resolve(hazelAppStyles.composerSuggestion, { states: ["hover"] })
		expect(toHex(hovered.background!)).toBe(
			toHex(engine.resolveColor(hazelTokens.color["wash-strong"], { colorScheme: "light" })),
		)
		mount({ suggestions: people }, [])
		const row = '[data-ts="composer"] > [data-ts-part="suggestions"] [data-ts-part="suggestion"]'
		expect(rule('[data-ts="composer"] > [data-ts-part="suggestions"]')).toContain(
			"--ts-cutout: var(--ts-color-overlay);",
		)
		for (const name of ["suggestionPresence", "suggestionMark"])
			expect(rule(`${row} [data-ts-part="${name}"]`)).toContain(
				"box-shadow: 0 0 0 2px var(--ts-cutout, var(--ts-color-bg));",
			)
		expect(rule(`${row} [data-ts-part="suggestionPresence"][data-presence="offline"]`)).toContain(
			"background-color: var(--ts-cutout, var(--ts-color-bg));",
		)
	})

	it("gives inline code its own leading, so it never grows the editor's line", () => {
		mount({}, [])
		expect(rule('[data-ts="composer"] > [data-ts-part="input"] [data-ts-md="code"]')).toContain(
			"line-height: normal;",
		)
	})
})

describe("ts:composer context", () => {
	it("draws the reply bar and the edit bar, and closes with the button or Escape", () => {
		const { fired, set, part, node } = mount(
			{ context: { kind: "reply", author: "Maya Chen", text: "Can we ship it today?" } },
			["cancelContext"],
		)
		const bar = part("context")!
		expect(bar.hidden).toBe(false)
		expect(node.hasAttribute("data-context")).toBe(true)
		expect(bar.textContent).toBe("Replying toMaya ChenCan we ship it today?")
		const close = bar.querySelector<HTMLButtonElement>("[data-ts=button]")!
		expect(close.getAttribute("aria-label")).toBe("Cancel reply")
		close.click()
		expect(fired).toEqual([["cancelContext", {}]])

		set("context", { kind: "edit", text: "Shipping today" })
		expect(bar.textContent).toBe("Editing message")
		expect(close.getAttribute("aria-label")).toBe("Cancel editing")
		expect(key(part("input")!, { key: "Escape" }).defaultPrevented).toBe(true)
		expect(fired).toHaveLength(2)

		set("context", null)
		expect(bar.hidden).toBe(true)
		expect(node.hasAttribute("data-context")).toBe(false)
		expect(key(part("input")!, { key: "Escape" }).defaultPrevented).toBe(false)
		expect(fired).toHaveLength(2)
	})

	it("raises editLast on Up in an empty composer only", () => {
		const { fired, part, set } = mount({}, ["editLast", "change"])
		const area = part("input")!
		expect(key(area, { key: "ArrowUp" }).defaultPrevented).toBe(true)
		expect(key(area, { key: "ArrowUp", shiftKey: true }).defaultPrevented).toBe(false)
		set("value", { text: "draft", rev: 0, edit: 0 })
		expect(key(area, { key: "ArrowUp" }).defaultPrevented).toBe(false)
		expect(fired.filter(([event]) => event === "editLast")).toHaveLength(1)
	})
})

describe("ts:composer G3", () => {
	it("says so when an open trigger finds nothing, and only then", () => {
		const { part, set } = mount({ emptyText: "No users found" }, ["trigger", "change"])
		const panel = part("suggestions")!
		expect(panel.hidden).toBe(true)
		const view = editorOf(part("input")!)!
		view.dispatch(view.state.tr.insertText("@"))
		view.someProp("handleTextInput", (handle) => handle(view, 1, 1, "@", () => view.state.tr))
		set("suggestions", [])
		expect(panel.hidden).toBe(false)
		expect(part("suggestionEmpty")?.textContent).toBe("No users found")
		set("suggestions", people)
		expect(part("suggestionEmpty")).toBeNull()
	})

	it("chips a command's arguments, required ones emphasized", () => {
		const { node } = mount(
			{
				suggestions: [
					{
						id: "deploy",
						label: "/deploy",
						description: "Ship a build",
						chips: [{ label: "env", required: true }, { label: "tag" }],
					},
				],
			},
			[],
		)
		const chips = [...node.querySelectorAll<HTMLElement>("[data-ts-part=suggestionChip]")]
		expect(chips.map((chip) => chip.textContent)).toEqual(["<env>", "[tag]"])
		expect(chips.map((chip) => chip.hasAttribute("data-emphasized"))).toEqual([true, false])
	})

	it("reports the row under the pointer, but not the active one", () => {
		const { fired, node } = mount({ suggestions: people, activeSuggestion: "u1" }, ["hoverSuggestion"])
		const [first, second] = [...node.querySelectorAll<HTMLElement>("[role=option]")]
		first!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }))
		second!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }))
		expect(fired).toEqual([["hoverSuggestion", { id: "u2" }]])
		expect(second!.hasAttribute("data-selected")).toBe(false)
		expect(first!.hasAttribute("data-selected")).toBe(true)
	})

	it("names mentions from `mentions`", () => {
		const { part, set } = mount({ value: { text: "hi @[userId:u9]", rev: 1, edit: 0 } }, [])
		expect(part("mention")?.textContent).toBe("@u9")
		set("mentions", [{ id: "u9", name: "Ada Lovelace" }])
		expect(part("mention")?.textContent).toBe("@Ada Lovelace")
	})

	it("raises escape with no context, and leave on Shift+Tab", () => {
		const { fired, part } = mount({}, ["escape", "leave"])
		const area = part("input")!
		expect(key(area, { key: "Escape" }).defaultPrevented).toBe(true)
		expect(key(area, { key: "Tab", shiftKey: true }).defaultPrevented).toBe(true)
		expect(key(area, { key: "Tab" }).defaultPrevented).toBe(false)
		expect(fired).toEqual([
			["escape", {}],
			["leave", {}],
		])
	})

	it("selects by markdown offsets and tears the editor down on dispose", () => {
		const made = composer.create({
			document,
			tag: "ts:composer",
			outer: (tagName) => {
				const node = document.createElement(tagName)
				node.dataset.ts = "composer"
				return node
			},
			self: (node, set) => ({ tag: "ts:composer", outer: node, content: node, set, events: undefined }),
		})
		document.body.append(made.outer)
		made.set("value", { text: "one **two** three", rev: 1, edit: 0 })
		const area = made.outer.querySelector<HTMLElement>("[data-ts-part=input]")!
		const view = editorOf(area)!
		made.select?.(4, 11)
		const { from, to } = view.state.selection
		expect(view.state.doc.textBetween(from, to)).toBe("**two**")
		for (const text of ["```\nabcdef\n```", "| abcdef | Foo |\n| --- | --- |\n| 12 | 34 |"]) {
			made.set("value", { text, rev: 2, edit: 1 })
			const start = text.indexOf("abc") + 3
			made.select?.(start, start + 2)
			const selected = view.state.selection
			expect(view.state.doc.textBetween(selected.from, selected.to)).toBe("de")
			expect(made.readSelection?.()).toEqual({ start, end: start + 2 })
		}
		made.dispose?.()
		expect(editorOf(area)).toBeUndefined()
		expect(view.isDestroyed).toBe(true)
	})
})
