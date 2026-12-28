// @vitest-environment happy-dom
import { Renderer, UiSchema } from "@effect/ui"
import { screen } from "@mapletechlabs/tessera"
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { generateCss } from "@mapletechlabs/tessera/css"
import { cssOptions } from "../../scripts/generate.ts"
import { ChannelList } from "../demo/ChannelList.ts"
import { ActivityChart, MeshBackground } from "../demo/extensions.ts"
import { Rows, RowsMessage } from "../demo/Rows.ts"
import { activityChartExtension } from "../demo/web-extensions.ts"
import {
	StyleContractError,
	createTheme,
	defineTokens,
	hazel,
	hazelAppStyles,
	hazelLayouts,
	hazelStyles,
	hazelThemes,
	style,
} from "../style/index.ts"
import { Tessera } from "../vocabulary/index.ts"
import { validateWebExtensions } from "./extensions.ts"
import * as WebHost from "./host.ts"
import { create, hazelExtensions, hazelExtensionsLayer } from "./primitives.ts"
import { makeWebExtensions } from "./extensions.ts"
import { applyWebStyle, applyWebTheme } from "./style.ts"

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

const container = () => {
	document.body.innerHTML = ""
	const element = document.createElement("div")
	document.body.append(element)
	return element
}

const titles = (root: Element) =>
	[...root.querySelectorAll("[data-ts=item] [data-ts-part=title]")].map((node) => node.textContent)

const PressMessage = UiSchema.TaggedEnum({ PressedTile: {}, PressedPoint: { index: Schema.Finite } })

/** A tile with a definition label and a chart, logging the presses they raise (`press-inner-controls`). */
const Presses = Tessera.component({
	name: "Presses",
	props: Schema.Struct({}),
	model: Schema.Struct({ log: Schema.Array(Schema.String) }),
	message: PressMessage,
}).make({
	init: () => ({ log: [] }),
	update: {
		PressedTile: ($) => $.evolve({ log: (log) => [...log, "tile"] }),
		PressedPoint: ($, { index }) => $.evolve({ log: (log) => [...log, `point ${index}`] }),
	},
	view: (h) =>
		h.stack.children(
			h.statTile
				.label("Seats")
				.value("42")
				.definition("Paid seats in use")
				.on("press", () => PressMessage.PressedTile()),
			h.chart
				.label("Seats")
				.series([{ key: "seats", label: "Seats", tone: "series1", values: [1, 2, 3] }])
				.labels(["Mon", "Tue", "Wed"])
				.on("press", ({ index }) => PressMessage.PressedPoint({ index })),
		),
})

const RowMessage = UiSchema.TaggedEnum({ PressedRow: {}, PressedOptions: {} })

/** A linked row with an options button in its actions slot, logging which press each click raises. */
const RowWithActions = Tessera.component({
	name: "RowWithActions",
	props: Schema.Struct({}),
	model: Schema.Struct({ log: Schema.Array(Schema.String) }),
	message: RowMessage,
}).make({
	init: () => ({ log: [] }),
	update: {
		PressedRow: ($) => $.evolve({ log: (log) => [...log, "row"] }),
		PressedOptions: ($) => $.evolve({ log: (log) => [...log, "options"] }),
	},
	view: (h) =>
		h.item
			.title("design")
			.href("#/design")
			.on("press", () => RowMessage.PressedRow())
			.actions(
				h.menu
					.label("Channel options")
					.entries([{ entries: [{ id: "mute", label: "Mute" }] }])
					.on("select", () => RowMessage.PressedOptions())
					.trigger(h.button.icon("dots").iconOnly().label("Channel options")),
			),
})

describe("web host", () => {
	it("keeps a menu trigger in an item's actions slot from pressing the row", async () => {
		const root = container()
		await Effect.gen(function* () {
			const app = yield* Renderer.mount(RowWithActions, {}, root)
			yield* Effect.promise(settle)
			;(root.querySelector("[data-ts-slot=actions] button") as HTMLElement).click()
			yield* Effect.promise(settle)
			expect(app.model()?.log).toEqual([])
			;(root.querySelector("[data-ts=item] [data-ts-part=title]") as HTMLElement).click()
			yield* Effect.promise(settle)
			expect(app.model()?.log).toEqual(["row"])
		}).pipe(
			Effect.provide(WebHost.layer({ extensions: [activityChartExtension] })),
			Effect.scoped,
			Effect.runPromise,
		)
	})

	it("keeps an inner control's click and a chart's own press from raising a bare press", async () => {
		const root = container()
		await Effect.gen(function* () {
			const app = yield* Renderer.mount(Presses, {}, root)
			yield* Effect.promise(settle)
			;(root.querySelector("[data-ts=statTile] [data-ts-part=term]") as HTMLElement).click()
			yield* Effect.promise(settle)
			expect(app.model()?.log).toEqual([])
			;(root.querySelector("[data-ts=statTile] [data-ts-part=value]") as HTMLElement).click()
			yield* Effect.promise(settle)
			expect(app.model()?.log).toEqual(["tile"])
			;(root.querySelector("[data-ts=chart] [data-ts-part=legend]") as HTMLElement).click()
			yield* Effect.promise(settle)
			expect(app.model()?.log).toEqual(["tile"])
		}).pipe(
			Effect.provide(WebHost.layer({ extensions: [activityChartExtension] })),
			Effect.scoped,
			Effect.runPromise,
		)
	})

	it("builds each ts tag's structure, swaps link and button, and keeps nodes across a keyed reorder", async () => {
		const root = container()
		await Effect.gen(function* () {
			const app = yield* Renderer.mount(Rows, {}, root)
			yield* Effect.promise(settle)

			const section = root.querySelector(":scope > [data-ts=section]")!
			expect(section.tagName).toBe("SECTION")
			expect(section.querySelector(":scope > h2[data-ts-part=title]")?.textContent).toBe("Rows")
			const items = [...section.querySelectorAll(":scope > [data-ts-part=content] > [data-ts=item]")]
			expect(titles(root)).toEqual(["A", "B", "C"])
			// Slots are child elements inside the item's one content parent.
			const b = items[1]!
			expect(
				b.querySelector(
					":scope > a[data-ts-part=control] > [data-ts-part=content] > [data-ts=slot][data-name=leading] > [data-ts=icon][data-name=hashtag] > svg",
				),
			).not.toBeNull()
			expect(b.querySelector(":scope > a")?.getAttribute("href")).toBe("#/b")
			const slot = b.querySelector("[data-ts=slot]")!

			// Press b through the DOM: it becomes the selected row and a button, its slot node kept.
			;(b.querySelector("[data-ts-part=title]") as HTMLElement).click()
			yield* Effect.promise(settle)
			expect(app.model()?.selected).toBe("b")
			expect(b.hasAttribute("data-selected")).toBe(true)
			const control = b.querySelector(":scope > [data-ts-part=control]")!
			expect(control.tagName).toBe("BUTTON")
			expect(control.getAttribute("aria-current")).toBe("page")
			expect(b.querySelector("[data-ts=slot]")).toBe(slot)

			// Keyed reorder: the same item nodes, in the new order, still answering presses.
			app.send(RowsMessage.Reversed())
			yield* Effect.promise(settle)
			expect(titles(root)).toEqual(["C", "B", "A"])
			const after = [...section.querySelectorAll("[data-ts=item]")]
			expect(after).toEqual([items[2], items[1], items[0]])
			;(after[0]!.querySelector("[data-ts-part=title]") as HTMLElement).click()
			yield* Effect.promise(settle)
			expect(app.model()?.selected).toBe("c")
			expect(after[1]!.querySelector(":scope > [data-ts-part=control]")?.tagName).toBe("A")

			app.send(RowsMessage.Removed({ id: "a" }))
			yield* Effect.promise(settle)
			expect(titles(root)).toEqual(["C", "B"])
		}).pipe(
			Effect.provide(WebHost.layer({ extensions: [activityChartExtension] })),
			Effect.scoped,
			Effect.runPromise,
		)
	})

	it("draws the web-only extension and the iOS-only one's fallback", async () => {
		await Effect.runPromise(
			validateWebExtensions([MeshBackground, ActivityChart]).pipe(
				Effect.provide(hazelExtensionsLayer([activityChartExtension])),
			),
		)
		const root = container()
		const sections = [
			{ title: "Team", channels: [{ id: "c1", title: "general", symbol: "number", unread: 2 }] },
			{
				title: "Direct messages",
				channels: [{ id: "d1", title: "Grace Hopper", initials: "GH", unread: 0 }],
			},
		]
		await Effect.gen(function* () {
			yield* Renderer.mount(ChannelList, { sections, tickMs: 0 }, root)
			yield* Effect.promise(settle)
			const screen = root.querySelector(":scope > main[data-ts=screen]")!
			expect(screen.querySelector(":scope > header > h1")?.textContent).toBe("Channels")

			const chart = screen.querySelector("[data-ts=ext][data-ext=ActivityChart]")!
			expect(chart.hasAttribute("data-drawn")).toBe(true)
			expect(chart.querySelector(":scope > [data-ts-part=surface] > canvas")).not.toBeNull()

			const mesh = screen.querySelector("[data-ts=ext][data-ext=MeshBackground]")!
			expect(mesh.hasAttribute("data-drawn")).toBe(false)
			expect(mesh.querySelector(":scope > [data-ts-part=surface]")?.childElementCount).toBe(0)
			expect(
				mesh.querySelector(
					":scope > [data-ts-part=content] > [data-ts=slot][data-name=fallback] > [data-ts=text]",
				)?.textContent,
			).toBe("Mesh background: drawn on iOS")

			const general = screen.querySelector("[data-ts=item]")!
			expect(general.querySelector("[data-ts-part=badge]")?.textContent).toBe("2")
			expect(general.hasAttribute("data-emphasized")).toBe(true)
			expect(screen.querySelector("[data-ts=avatar]")?.textContent).toBe("G")
			const action = screen.querySelector("[data-ts=section] [data-ts=action]")!
			expect(action.tagName).toBe("BUTTON")
			expect(action.getAttribute("aria-label")).toBe("New in Team")
		}).pipe(
			Effect.provide(WebHost.layer({ extensions: [activityChartExtension] })),
			Effect.scoped,
			Effect.runPromise,
		)
	})

	it("mounts strict hazel.screen and hazel.component under WebHost.layer({ designSystem: hazel })", async () => {
		const CounterBadge = hazel.component({
			props: { count: Schema.Finite },
			events: { press: Schema.Void },
			view: (h, props, emit) =>
				h.pressable
					.label("Increment")
					.style(hazelStyles.button({ variant: "primary", size: "small" }))
					.on("press", emit.press)
					.children(
						h.text
							.style(hazelStyles.text({ role: "label", tone: "onPrimary" }))
							.children(`Count: ${props.count}`),
					),
		})
		const StrictMsg = UiSchema.TaggedEnum({ Inc: {} })
		const StrictCounter = hazel
			.screen({
				name: "StrictCounter",
				props: Schema.Struct({}),
				model: Schema.Struct({ count: Schema.Finite }),
				message: StrictMsg,
			})
			.make({
				init: () => ({ count: 0 }),
				update: { Inc: ($) => $.evolve({ count: (n) => n + 1 }) },
				view: (h, model) =>
					h.box
						.theme(hazelThemes.dense)
						.style(hazelStyles.card)
						.children(
							CounterBadge(
								{ count: model.count, style: hazelLayouts.alignStart },
								{ press: () => StrictMsg.Inc() },
							),
						),
			})

		const root = container()
		await Effect.gen(function* () {
			const app = yield* hazel.mount(StrictCounter, {}, root)
			yield* Effect.promise(settle)
			const button = root.querySelector("button") as HTMLButtonElement
			expect(button.textContent).toBe("Count: 0")
			button.click()
			yield* Effect.promise(settle)
			expect(app.model()?.count).toBe(1)
			expect(button.textContent).toBe("Count: 1")
		}).pipe(Effect.provide(WebHost.layer({ designSystem: hazel })), Effect.scoped, Effect.runPromise)
	})

	it("rejects unbranded styles and raw numeric primitive props at runtime under strict WebHost", async () => {
		const violations: Array<StyleContractError> = []
		const RawStyledScreen = screen({
			name: "RawStyledScreen",
			props: Schema.Struct({}),
			model: Schema.Struct({}),
			message: UiSchema.TaggedEnum({}),
		}).make({
			init: () => ({}),
			update: {},
			view: (h) => h.box.style(style({ background: "#ff0000" })).children(h.text("bad")),
		})

		const RawPaddingScreen = screen({
			name: "RawPaddingScreen",
			props: Schema.Struct({}),
			model: Schema.Struct({}),
			message: UiSchema.TaggedEnum({}),
		}).make({
			init: () => ({}),
			update: {},
			view: (h) => h.box.padding(16).children(h.text("bad")),
		})

		const root1 = container()
		await Effect.gen(function* () {
			yield* Renderer.mount(RawStyledScreen, {}, root1)
			yield* Effect.promise(settle)
		}).pipe(
			Effect.provide(
				WebHost.layer({
					designSystem: hazel,
					onStyleViolation: (err) => {
						violations.push(err)
					},
				}),
			),
			Effect.scoped,
			Effect.runPromise,
		)
		expect(root1.textContent).toBe("")

		const root2 = container()
		await Effect.gen(function* () {
			yield* Renderer.mount(RawPaddingScreen, {}, root2)
			yield* Effect.promise(settle)
		}).pipe(
			Effect.provide(
				WebHost.layer({
					designSystem: hazel,
					onStyleViolation: (err) => {
						violations.push(err)
					},
				}),
			),
			Effect.scoped,
			Effect.runPromise,
		)
		expect(root2.textContent).toBe("")

		expect(violations).toHaveLength(2)
		expect(violations[0]).toBeInstanceOf(StyleContractError)
		expect(violations[0]?.message).toContain("hazel")
		expect(violations[1]).toBeInstanceOf(StyleContractError)
		expect(violations[1]?.message).toContain("raw numeric primitive prop")

		// Imperative web style helpers enforce strict branded styles & themes too
		const el = document.createElement("div")
		expect(() => applyWebStyle(el, hazelAppStyles.gifPanel)).not.toThrow()
		expect(() =>
			// @ts-expect-error intentionally passing an unbranded style to verify runtime guard
			applyWebStyle(el, style({ background: "#ff0000" })),
		).toThrow(StyleContractError)
		const foreignTokens = defineTokens({ color: { bg: "#000000" } })
		expect(() =>
			// @ts-expect-error intentionally passing a foreign theme to verify runtime guard
			applyWebTheme(el, createTheme(foreignTokens, { name: "foreign-theme" })),
		).toThrow(StyleContractError)
	})

	it("mounts vocabulary primitives with data-ts hooks and preserves press dispatch", async () => {
		const clicks: Array<string> = []
		const CardMsg = UiSchema.TaggedEnum({ Accept: {} })
		const Card = Tessera.component({
			name: "IncomingCard",
			props: Schema.Struct({}),
			model: Schema.Struct({ accepted: Schema.Boolean }),
			message: CardMsg,
		}).make({
			init: () => ({ accepted: false }),
			update: {
				Accept: ($) => {
					clicks.push("accepted")
					return $.evolve({ accepted: () => true })
				},
			},
			view: (h, model) =>
				h.frame.surface("inset").children(
					h.stack
						.axis("horizontal")
						.align("center")
						.density("compact")
						.children(
							h.avatar.name("Test caller").size("large"),
							h.spacer,
							h.button
								.label(model.accepted ? "Joined" : "Accept")
								.variant("outline")
								.circle(true)
								.on("press", () => CardMsg.Accept()),
						),
				),
		})

		const root = container()
		await Effect.gen(function* () {
			yield* Renderer.mount(Card, {}, root)
			yield* Effect.promise(settle)
			const frame = root.querySelector<HTMLElement>('[data-ts="frame"]')!
			const avatar = root.querySelector<HTMLElement>('[data-ts="avatar"]')!
			const stack = root.querySelector<HTMLElement>('[data-ts="stack"]')!
			const spacer = root.querySelector<HTMLElement>('[data-ts="spacer"]')!
			const button = root.querySelector<HTMLButtonElement>('[data-ts="button"]')!
			expect(frame.dataset.surface).toBe("inset")
			expect(avatar.dataset.size).toBe("large")
			expect(stack.dataset.axis).toBe("horizontal")
			expect(spacer.dataset.ts).toBe("spacer")
			expect(button.dataset.variant).toBe("outline")
			expect(button.hasAttribute("data-circle")).toBe(true)
			button.click()
			yield* Effect.promise(settle)
			expect(clicks).toEqual(["accepted"])
		}).pipe(Effect.provide(WebHost.layer()), Effect.scoped, Effect.runPromise)
	})

	it("shares a single set of 12 style[data-ts-bucket] elements between WebHost and applyWebStyle", async () => {
		const StyledScreen = hazel
			.screen({
				name: "SharedSheetScreen",
				props: Schema.Struct({}),
				model: Schema.Struct({}),
				message: UiSchema.TaggedEnum({}),
			})
			.make({
				init: () => ({}),
				update: {},
				view: (h) =>
					h.box
						.theme(hazelThemes.dense)
						.style(hazelStyles.card)
						.children(h.text.style(hazelStyles.text({ role: "body" })).children("Shared")),
			})

		const root = container()
		await Effect.gen(function* () {
			yield* hazel.mount(StyledScreen, {}, root)
			yield* Effect.promise(settle)

			const imperativeEl = document.createElement("div")
			root.append(imperativeEl)
			applyWebTheme(imperativeEl, hazelThemes.dense)
			applyWebStyle(imperativeEl, hazelAppStyles.gifPanel)

			const buckets = document.head.querySelectorAll("style[data-ts-bucket]")
			expect(buckets).toHaveLength(12)
			expect(imperativeEl.classList.length).toBeGreaterThan(0)
		}).pipe(Effect.provide(WebHost.layer({ designSystem: hazel })), Effect.scoped, Effect.runPromise)
	})

	it("emits only defined --ts-* CSS variables in Hazel web renderer stylesheets", async () => {
		const css = await Effect.runPromise(generateCss(cssOptions))
		const defined = new Set(Array.from(css.matchAll(/(--ts-[a-zA-Z0-9_-]+)\s*:/g), ([, name]) => name))
		const localVars = new Set([
			"--ts-cutout",
			"--ts-call-ring",
			"--ts-call-tile-width",
			"--ts-call-tile-height",
			"--ts-slider-level",
		])

		for (const tag of ["ts:message", "ts:composer", "ts:callTile", "ts:callStage"]) {
			const primitive = create(document, tag)
			primitive?.dispose?.()
		}
		const extensions = await Effect.runPromise(makeWebExtensions(hazelExtensions))
		const surface = document.createElement("div")
		extensions
			.mount(surface, "BrandPanel", { pictures: "/images", homeHref: "/", tagline: null }, () => false)
			?.dispose?.()
		extensions.mount(surface, "GifPicker", { open: false }, () => false)?.dispose?.()

		const hazelSheets: ReadonlyArray<readonly [string, string]> = [
			["chat", "#ts-chat-styles"],
			["composer", 'style[data-ts-renderer="composer"]'],
			["callTile", 'style[data-ts-sheet="callTile"]'],
			["callStage", 'style[data-ts-sheet="callStage"]'],
			["brandPanel", 'style[data-ts-sheet="brandPanel"]'],
			["gifPicker", 'style[data-ts-sheet="gifPicker"]'],
		]
		const missing: Array<string> = []
		for (const [name, selector] of hazelSheets) {
			const sheet = document.head.querySelector(selector)
			expect(sheet, `renderer sheet ${name}`).not.toBeNull()
			for (const [, varName = ""] of (sheet?.textContent ?? "").matchAll(
				/var\((--ts-[a-zA-Z0-9_-]+)[),]/g,
			)) {
				if (localVars.has(varName) || defined.has(varName)) continue
				missing.push(`${name}: ${varName}`)
			}
		}
		expect(missing).toEqual([])
	})
})
