// @vitest-environment happy-dom
import { Renderer, UiSchema } from "@effect/ui"
import { Effect, Layer, Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { CommandDemo } from "../demo/CommandDemo.ts"
import { Tessera, TesseraCommand, TextField } from "../vocabulary/index.ts"
import { WebHost } from "@mapletechlabs/tessera/web/host"
import { hazelPrimitivesLayer } from "./primitives.ts"

const fullWebHost = WebHost.layer().pipe(Layer.provide(hazelPrimitivesLayer))

const settle = Effect.sleep("40 millis")
const press = (target: Element | null, key: string, init: KeyboardEventInit = {}) =>
	target?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }))

describe("a command palette made of the shared controls", () => {
	it("drives a listbox from its field: the row, the completion and the scope are the screen's", async () => {
		const root = document.createElement("main")
		document.body.append(root)
		await Effect.gen(function* () {
			yield* Renderer.mount(CommandDemo, {}, root)
			yield* settle
			const sheet = root.querySelector("[data-ts=sheet]")
			expect(sheet?.getAttribute("data-chrome")).toBe("none")
			expect(sheet?.getAttribute("data-placement")).toBe("top")
			expect(sheet?.getAttribute("data-width")).toBe("wide")
			const field = root.querySelector("[data-ts=searchField]")
			expect(field?.getAttribute("data-style")).toBe("bare")
			const input = field?.querySelector("input") ?? null
			const token = field?.querySelector('[data-ts-part="token"]')
			expect(token?.textContent).toBe("Tabs")
			expect(token?.hasAttribute("hidden")).toBe(false)

			// The rows are options with their detail on the title's line; the first is current.
			const rows = () => [...root.querySelectorAll("[data-ts=item]")]
			expect(rows()).toHaveLength(3)
			expect(rows()[0]?.querySelector('[data-ts-part="detail"]')?.textContent).toBe("github.com")
			const controls = () => rows().map((row) => row.querySelector('[data-ts-part="control"]'))
			expect(controls()[0]?.getAttribute("role")).toBe("option")
			expect(root.querySelector('[role="listbox"]')?.getAttribute("aria-label")).toBe("Results")
			expect(controls().map((control) => control?.getAttribute("aria-selected"))).toEqual([
				"true",
				"false",
				"false",
			])

			// The field is the listbox's combobox, naming the current row; the screen's keys move it.
			input?.dispatchEvent(new FocusEvent("focus"))
			expect(input?.getAttribute("role")).toBe("combobox")
			expect(input?.getAttribute("aria-activedescendant")).toBe(controls()[0]?.id)
			press(input, "j", { ctrlKey: true })
			yield* settle
			expect(rows()[1]?.hasAttribute("data-current")).toBe(true)
			expect(input?.getAttribute("aria-activedescendant")).toBe(controls()[1]?.id)
			press(input, "ArrowUp")
			yield* settle
			expect(rows()[0]?.hasAttribute("data-current")).toBe(true)

			// Typing narrows the rows and offers the rest of the first; Tab at the end takes it.
			if (input) input.value = "gi"
			input?.setSelectionRange(2, 2)
			input?.dispatchEvent(new Event("input", { bubbles: true }))
			yield* settle
			expect(rows()).toHaveLength(1)
			const completion = field?.querySelector('[data-ts-part="completion"]')
			expect(completion?.textContent).toBe("tHub")
			input?.setSelectionRange(2, 2)
			press(input, "Tab")
			yield* settle
			expect(input?.value).toBe("gitHub")

			// Backspace on an empty field leaves the scope.
			if (input) input.value = ""
			input?.dispatchEvent(new Event("input", { bubbles: true }))
			yield* settle
			press(input, "Backspace")
			yield* settle
			expect(token?.hasAttribute("hidden")).toBe(true)
		}).pipe(Effect.provide(fullWebHost), Effect.scoped, Effect.runPromise)
		root.remove()
	})

	it("lets the screen's keys win, names the field, colours its token and holds what trails it", async () => {
		const Message = UiSchema.TaggedEnum({ Pressed: { chord: Schema.String }, Accepted: {}, Hovered: {} })
		// A product's own piece, which a core screen can still name.
		const Favicon = Tessera.extension({
			name: "test.favicon",
			props: Schema.Struct({ url: Schema.String }),
			platforms: ["ios"],
		})
		const Field = Tessera.component({
			name: "Field",
			props: Schema.Struct({}),
			model: Schema.Struct({
				chords: Schema.Array(Schema.String),
				accepted: Schema.Finite,
				hovered: Schema.Finite,
			}),
			message: Message,
		}).make({
			init: () => ({ chords: [], accepted: 0, hovered: 0 }),
			update: {
				Pressed: ($, { chord }) => $.evolve({ chords: (chords) => [...chords, chord] }),
				Accepted: ($) => $.evolve({ accepted: (n) => n + 1 }),
				Hovered: ($) => $.evolve({ hovered: (n) => n + 1 }),
			},
			view: (h, model) =>
				h.stack.children(
					h.searchField
						.appearance("bare")
						.placeholder("Search…")
						.label("Search or enter address")
						.value({ text: "yo", rev: 0, edit: 1 } satisfies TextField.State)
						.completion("utube.com")
						.token("YouTube")
						.tokenColor("#6938EF")
						.keys(["Tab"])
						.leading(h.text.children("Archive"))
						.trailing(h.text.tone("muted").children(`Search YouTube ${model.chords.length}`))
						.on("key", ({ chord }) => Message.Pressed({ chord }))
						.on("accept", () => Message.Accepted()),
					h.list.role("listbox").children(
						h.item
							.key("a")
							.title(`A ${model.hovered}`)
							.leading(
								h
									.extension(Favicon, { url: "https://example.com" })
									.fallback(h.text.children("Favicon fallback")),
							)
							.on("hover", () => Message.Hovered()),
					),
				),
		})
		const root = document.createElement("main")
		document.body.append(root)
		await Effect.gen(function* () {
			yield* Renderer.mount(Field, {}, root)
			yield* settle
			const field = root.querySelector("[data-ts=searchField]")
			const input = field?.querySelector("input") ?? null
			expect(input?.getAttribute("aria-label")).toBe("Search or enter address")
			// The web does not draw the extension: its fallback stands in.
			expect(root.textContent).toContain("Favicon fallback")
			expect(input?.placeholder).toBe("Search…")
			const token = field?.querySelector<HTMLElement>('[data-ts-part="token"]')
			expect(token?.hasAttribute("data-colored")).toBe(true)
			expect(token?.style.getPropertyValue("--ts-token-ink")).toBe("#ffffff")
			// A leading slot stands in place of the search glyph; the trailing slot at the field's end.
			expect(field?.querySelector('[data-ts-slot="leading"]')?.textContent).toBe("Archive")

			expect(field?.lastElementChild?.getAttribute("data-ts")).toBe("slot")
			expect(field?.lastElementChild?.textContent).toBe("Search YouTube 0")

			// Tab is the screen's: it raises `key`, not `accept`, though a completion is offered.
			input?.setSelectionRange(2, 2)
			press(input, "Tab")
			yield* settle
			expect(field?.lastElementChild?.textContent).toBe("Search YouTube 1")

			// A mouse moving onto the row raises `hover` once; a move with no movement raises nothing.
			const row = root.querySelector("[data-ts=item]")
			const move = (movementX: number) =>
				row?.dispatchEvent(
					new PointerEvent("pointermove", { pointerType: "mouse", movementX, bubbles: true }),
				)
			move(0)
			move(3)
			move(3)
			yield* settle
			expect(row?.querySelector('[data-ts-part="title"]')?.textContent).toContain("A 1")
			row?.dispatchEvent(new PointerEvent("pointerleave"))
			move(2)
			yield* settle
			expect(row?.querySelector('[data-ts-part="title"]')?.textContent).toContain("A 2")
		}).pipe(Effect.provide(fullWebHost), Effect.scoped, Effect.runPromise)
		root.remove()
	})

	it("focuses and selects a field's text once the render that set it is committed", async () => {
		const Query = Renderer.ref("Field.query")
		const Message = UiSchema.TaggedEnum({ Opened: {}, Done: { found: Schema.Boolean } })
		const Field = Tessera.component({
			name: "Field",
			props: Schema.Struct({}),
			model: Schema.Struct({ query: TextField.State, found: Schema.Boolean }),
			message: Message,
		}).make({
			init: () => ({ query: TextField.empty, found: false }),
			update: {
				// The same update sets the text and selects it: the selection waits for the render.
				Opened: ($) =>
					$.evolve({ query: (query) => TextField.set(query, "example.com") }).run(
						TesseraCommand.select(Query, { start: 0, end: "example.com".length }, (result) =>
							Message.Done({ found: Result.isSuccess(result) }),
						),
					),
				Done: ($, { found }) => $.evolve({ found }),
			},
			view: (h, model) =>
				h.stack.children(
					h.searchField.ref(Query).value(model.query),
					h.button.label(model.found ? "Selected" : "Open").on("press", () => Message.Opened()),
				),
		})
		const root = document.createElement("main")
		document.body.append(root)
		await Effect.gen(function* () {
			yield* Renderer.mount(Field, {}, root)
			yield* settle
			root.querySelector("button")?.click()
			yield* settle
			const input = root.querySelector("input")
			expect(document.activeElement).toBe(input)
			expect([input?.selectionStart, input?.selectionEnd]).toEqual([0, 11])
			expect(root.querySelector("button")?.textContent).toContain("Selected")
		}).pipe(Effect.provide(fullWebHost), Effect.scoped, Effect.runPromise)
		root.remove()
	})

	it("supports maxLength and escape on textField and measure on button", async () => {
		const Btn = Renderer.ref("Inline.btn")
		const Message = UiSchema.TaggedEnum({
			Escaped: {},
			Measure: {},
			Measured: { found: Schema.Boolean },
		})
		const Inline = Tessera.component({
			name: "InlineField",
			props: Schema.Struct({}),
			model: Schema.Struct({ escaped: Schema.Boolean, measured: Schema.Boolean }),
			message: Message,
		}).make({
			init: () => ({ escaped: false, measured: false }),
			update: {
				Escaped: ($) => $.evolve({ escaped: () => true }),
				Measure: ($) =>
					$.run(
						TesseraCommand.measure(Btn, (rect) =>
							Message.Measured({ found: Result.isSuccess(rect) }),
						),
					),
				Measured: ($, { found }) => $.evolve({ measured: () => found }),
			},
			view: (h, model) =>
				h.stack.children(
					h.textField
						.value({ text: "hello", rev: 0, edit: 0 } satisfies TextField.State)
						.maxLength(16)
						.on("escape", () => Message.Escaped()),
					h.button
						.ref(Btn)
						.label(`${model.escaped ? "escaped" : "open"}:${model.measured ? "measured" : "raw"}`)
						.on("press", () => Message.Measure()),
				),
		})
		const root = document.createElement("main")
		document.body.append(root)
		await Effect.gen(function* () {
			yield* Renderer.mount(Inline, {}, root)
			yield* settle
			const input = root.querySelector("input")
			const btn = root.querySelector<HTMLElement>("[data-ts=button]")
			expect(input?.maxLength).toBe(16)
			press(input, "Escape")
			yield* settle
			expect(btn?.textContent).toContain("escaped:raw")
			btn?.click()
			yield* settle
			expect(btn?.textContent).toContain("escaped:measured")
		}).pipe(Effect.provide(fullWebHost), Effect.scoped, Effect.runPromise)
		root.remove()
	})
})
