// @vitest-environment happy-dom
/**
 * Real-world Hazel Settings screen test:
 * - Written ONCE in pure `@effect/ui` using `hazelStyles`, `hazelThemes`, and host-mapped controls
 *   (`HazelToggle`, `HazelSheet`, `HazelMenu`, `HazelDatePicker`).
 * - Runs on `WebHost` with `HazelPortableLayer` (styled 5-primitive implementations).
 * - Runs the EXACT SAME screen on `NativeHost` with `HazelAppleLayer` (native SwiftUI tags + events).
 */
import { Renderer, UiSchema, type View } from "@effect/ui"
import { HostComponent, screen } from "@mapletechlabs/tessera"
import { NativeHost, NativeTestHarness } from "@mapletechlabs/tessera/native/host"
import { WebHost } from "@mapletechlabs/tessera/web/host"
import { Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
	HazelAppleElements,
	HazelAppleLayer,
	HazelDatePicker,
	HazelMenu,
	HazelPortableLayer,
	HazelSheet,
	HazelToggle,
	hazelStyles,
	hazelThemes,
} from "./base.ts"

const Msg = UiSchema.TaggedEnum({
	SetDark: { checked: Schema.Boolean },
	SetDate: { value: Schema.String },
	PickedMenu: { id: Schema.String },
	OpenSheet: {},
	CloseSheet: {},
})

const HazelSettingsScreen = screen({
	name: "HazelSettings",
	props: Schema.Struct({}),
	model: Schema.Struct({
		dark: Schema.Boolean,
		date: Schema.String,
		lastAction: Schema.String,
		sheetOpen: Schema.Boolean,
	}),
	message: Msg,
}).make({
	init: () => ({
		dark: false,
		date: "2026-12-20",
		lastAction: "none",
		sheetOpen: false,
	}),
	update: {
		SetDark: ($, { checked }) => $.evolve({ dark: checked }),
		SetDate: ($, { value }) => $.evolve({ date: value }),
		PickedMenu: ($, { id }) => $.evolve({ lastAction: id }),
		OpenSheet: ($) => $.evolve({ sheetOpen: true }),
		CloseSheet: ($) => $.evolve({ sheetOpen: false }),
	},
	view: (h, m) =>
		h.box
			.theme(m.dark ? hazelThemes.dark : hazelThemes.light)
			.style(hazelStyles.card)
			.children(
				h.box
					.style(hazelStyles.stack({ axis: "horizontal", justify: "between", density: "compact" }))
					.children(
						h.text.style(hazelStyles.text({ role: "headline" })).children("Hazel Settings"),
						h.box
							.style(hazelStyles.badge({ tone: m.dark ? "accent" : "neutral", pill: true }))
							.children(h.text(m.dark ? "Dark" : "Light")),
					),
				h.box.style(hazelStyles.divider),
				HazelToggle.render(h, {
					key: "dark",
					props: { label: "Dark appearance", checked: m.dark },
					onEmit: { Changed: ({ checked }) => Msg.SetDark({ checked }) },
				}),
				HazelDatePicker.render(h, {
					key: "birthday",
					props: { label: "Reminder date", value: m.date },
					onEmit: { Changed: ({ value }) => Msg.SetDate({ value }) },
				}),
				h.box
					.style(hazelStyles.progressTrack)
					.children(h.box.style(hazelStyles.progressFill(m.dark ? 80 : 35))),
				h.box.style(hazelStyles.stack({ axis: "horizontal", density: "compact" })).children(
					HazelMenu.render(h, {
						key: "actions",
						props: {
							label: "Actions",
							entries: [
								{ id: "export", label: "Export JSON" },
								{ id: "reset", label: "Reset defaults", destructive: true },
							],
						},
						onEmit: { Selected: ({ id }) => Msg.PickedMenu({ id }) },
					}),
					h.pressable
						.label("About")
						.style(hazelStyles.button({ variant: "outline", size: "small" }))
						.on("press", Msg.OpenSheet())
						.children(h.text("About")),
				),
				h.text
					.style(hazelStyles.text({ role: "caption", tone: "muted" }))
					.children(`Action: ${m.lastAction} · Date: ${m.date}`),
				// Notice `footer` slot is OPTIONAL on HazelSheet!
				HazelSheet.render(h, {
					key: "about",
					props: { open: m.sheetOpen, title: "About Hazel" },
					slots: {
						body: h.text
							.style(hazelStyles.text({ role: "body" }))
							.children("Powered by Tessera."),
					},
					onEmit: { Dismissed: () => Msg.CloseSheet() },
				}),
			),
})

// Compile-time safety checks for HostComponent slots & events
class StaticBadge extends HostComponent.Service<StaticBadge>()("StaticBadge", {
	slots: ["content"] as const,
}) {}

function typeContracts(h: View.HelperBase<typeof Msg.Type, unknown>) {
	// Valid: omitting optional props & slots works!
	StaticBadge.render(h)
	// @ts-expect-error Raw text in a Tessera slot is rejected at compile time!
	StaticBadge.render(h, { slots: { content: "raw text" } })
	// @ts-expect-error Dead onEmit is rejected when events is omitted!
	StaticBadge.render(h, { onEmit: () => Msg.OpenSheet() })
}
void typeContracts

describe("Hazel host-mapped controls & full style kit", () => {
	it("renders and drives a complete Hazel screen on WebHost with HazelPortableLayer", async () => {
		const root = document.createElement("main")
		document.body.append(root)
		try {
			await Effect.gen(function* () {
				yield* Renderer.mount(HazelSettingsScreen, {}, root)
				yield* Effect.sleep("25 millis")

				expect(root.textContent).toContain("Hazel Settings")
				expect(root.textContent).toContain("Light")
				expect(root.querySelector<HTMLElement>("[data-ts-theme]")?.dataset.tsScheme).toBe("light")

				// Toggle dark mode via styled portable switch
				const toggle = root.querySelector<HTMLButtonElement>('[aria-label="Dark appearance"]')!
				toggle.click()
				yield* Effect.sleep("25 millis")
				expect(root.textContent).toContain("Dark")
				expect(root.querySelector<HTMLElement>("[data-ts-theme]")?.dataset.tsScheme).toBe("dark")

				// Pick a menu entry
				const details = root.querySelector("details")!
				details.open = true
				const exportBtn = [...details.querySelectorAll("button")].find(
					(b) => b.textContent === "Export JSON",
				)!
				exportBtn.click()
				yield* Effect.sleep("25 millis")
				expect(root.textContent).toContain("Action: export")

				// Open and dismiss sheet
				const aboutBtn = root.querySelector<HTMLButtonElement>('[aria-label="About"]')!
				aboutBtn.click()
				yield* Effect.sleep("25 millis")
				const dialog = root.querySelector("dialog")!
				expect(dialog.open).toBe(true)
				expect(dialog.textContent).toContain("Powered by Tessera.")
				const closeBtn = dialog.querySelector<HTMLButtonElement>('[aria-label="Close"]')!
				closeBtn.click()
				yield* Effect.sleep("25 millis")
				expect(dialog.open).toBe(false)
			}).pipe(
				Effect.provide(Layer.merge(WebHost.layer(), HazelPortableLayer)),
				Effect.scoped,
				Effect.runPromise,
			)
		} finally {
			root.remove()
		}
	})

	it("maps the EXACT SAME Hazel screen to native SwiftUI controls on NativeHost via HazelAppleLayer", async () => {
		await Effect.gen(function* () {
			const native = yield* NativeHost
			const harness = yield* NativeTestHarness
			yield* Renderer.mount(HazelSettingsScreen, {}, native.container)
			yield* Effect.sleep("25 millis")

			const batches = yield* harness.peekBatches
			const ops = batches[0]!.ops
			const toggleOp = ops.find((op) => op[0] === "create" && op[2] === "ts:appleToggle")
			const dateOp = ops.find((op) => op[0] === "create" && op[2] === "ts:appleDatePicker")
			const menuOp = ops.find((op) => op[0] === "create" && op[2] === "ts:appleMenu")
			const sheetOp = ops.find((op) => op[0] === "create" && op[2] === "ts:appleSheet")
			expect(toggleOp).toBeDefined()
			expect(dateOp).toBeDefined()
			expect(menuOp).toBeDefined()
			expect(sheetOp).toBeDefined()

			// Fire native SwiftUI Toggle, DatePicker, and Menu events over the wire!
			yield* native.receive(
				JSON.stringify(["fire", toggleOp![1], "change", { checked: true }, batches[0]!.seq]),
			)
			yield* Effect.sleep("25 millis")
			const seq2 = (yield* harness.peekBatches).at(-1)!.seq
			yield* native.receive(JSON.stringify(["fire", menuOp![1], "select", { id: "reset" }, seq2]))
			yield* Effect.sleep("25 millis")
			const seq3 = (yield* harness.peekBatches).at(-1)!.seq
			yield* native.receive(
				JSON.stringify(["fire", dateOp![1], "change", { value: "2027-01-01" }, seq3]),
			)
			yield* Effect.sleep("25 millis")

			const lastOps = (yield* harness.peekBatches).at(-1)!.ops
			expect(
				lastOps.some((op) => op[0] === "text" && op[2] === "Action: reset · Date: 2027-01-01"),
			).toBe(true)
		}).pipe(
			Effect.provide(
				Layer.merge(
					NativeHost.testLayer({ definitions: HazelAppleElements.definitions }),
					HazelAppleLayer,
				),
			),
			Effect.scoped,
			Effect.runPromise,
		)
	})
})
