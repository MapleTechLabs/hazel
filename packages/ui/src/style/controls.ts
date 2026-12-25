/**
 * Idiomatic `@effect/ui` host-mapped Hazel controls (`HostComponent.Service` + `Component.logic` + `Layer`).
 *
 * - Provide `HazelPortableLayer` to render every control with styled Hazel 5-primitive views (Web & SwiftUI).
 * - Provide `HazelAppleLayer` (with `HazelAppleElements.definitions` in `nativeCapabilitiesLayer` and
 *   `host.register(...)` in SwiftUI) to map the exact same screens to real native SwiftUI controls
 *   (`SwiftUI.Toggle`, `.sheet`, `SwiftUI.Menu`, `SwiftUI.DatePicker`).
 */
import { Component, UiSchema } from "@effect/ui"
import {
	defineElement,
	extendPrimitives,
	flag,
	HostComponent,
	screen,
	text,
	value,
} from "@mapletechlabs/tessera"
import { stylePropsFields } from "@mapletechlabs/tessera/style"
import { Schema } from "effect"
import { hazelStyles } from "./base.ts"

// ---------------------------------------------------------------------------
// 1. Host-Agnostic Component Contracts (pure @effect/ui Feature.Service style)
// ---------------------------------------------------------------------------

export const HazelMenuEntry = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	destructive: Schema.optional(Schema.Boolean),
	disabled: Schema.optional(Schema.Boolean),
})

export class HazelToggle extends HostComponent.Service<HazelToggle>()("HazelToggle", {
	props: Schema.Struct({
		label: Schema.String,
		checked: Schema.Boolean,
		disabled: Schema.optional(Schema.Boolean),
		...stylePropsFields,
	}),
	events: UiSchema.TaggedEnum({
		Changed: { checked: Schema.Boolean },
	}),
}) {}

export class HazelSheet extends HostComponent.Service<HazelSheet>()("HazelSheet", {
	props: Schema.Struct({
		open: Schema.Boolean,
		title: Schema.optional(Schema.String),
		persistent: Schema.optional(Schema.Boolean),
		...stylePropsFields,
	}),
	events: UiSchema.TaggedEnum({
		Dismissed: {},
	}),
	slots: ["body", "footer"] as const,
}) {}

export class HazelMenu extends HostComponent.Service<HazelMenu>()("HazelMenu", {
	props: Schema.Struct({
		label: Schema.String,
		entries: Schema.Array(HazelMenuEntry),
		disabled: Schema.optional(Schema.Boolean),
		...stylePropsFields,
	}),
	events: UiSchema.TaggedEnum({
		Selected: { id: Schema.String },
	}),
}) {}

export class HazelDatePicker extends HostComponent.Service<HazelDatePicker>()("HazelDatePicker", {
	props: Schema.Struct({
		label: Schema.String,
		value: Schema.String,
		min: Schema.optional(Schema.String),
		max: Schema.optional(Schema.String),
		disabled: Schema.optional(Schema.Boolean),
		...stylePropsFields,
	}),
	events: UiSchema.TaggedEnum({
		Changed: { value: Schema.String },
	}),
}) {}

// ---------------------------------------------------------------------------
// 2. Shared Host-Independent State Machines (`Component.define(...).logic`)
// ---------------------------------------------------------------------------

const ToggleMsg = UiSchema.TaggedEnum({ Toggled: { checked: Schema.Boolean } })
const ToggleLogic = Component.define({
	name: "HazelToggle",
	props: HazelToggle.props,
	model: Schema.Struct({}),
	message: ToggleMsg,
	events: HazelToggle.events,
}).logic({
	init: () => ({}),
	update: {
		Toggled: ($, { checked }) => $.emit(HazelToggle.events.Changed({ checked })),
	},
})

const SheetMsg = UiSchema.TaggedEnum({ Dismiss: {} })
const SheetLogic = Component.define({
	name: "HazelSheet",
	props: HazelSheet.props,
	model: Schema.Struct({}),
	message: SheetMsg,
	events: HazelSheet.events,
	slots: HazelSheet.slots,
}).logic({
	init: () => ({}),
	update: {
		Dismiss: ($) => $.emit(HazelSheet.events.Dismissed()),
	},
})

const MenuMsg = UiSchema.TaggedEnum({ Pick: { id: Schema.String } })
const MenuLogic = Component.define({
	name: "HazelMenu",
	props: HazelMenu.props,
	model: Schema.Struct({}),
	message: MenuMsg,
	events: HazelMenu.events,
}).logic({
	init: () => ({}),
	update: {
		Pick: ($, { id }) => $.emit(HazelMenu.events.Selected({ id })),
	},
})

const DateMsg = UiSchema.TaggedEnum({ Changed: { value: Schema.String } })
const DateLogic = Component.define({
	name: "HazelDatePicker",
	props: HazelDatePicker.props,
	model: Schema.Struct({}),
	message: DateMsg,
	events: HazelDatePicker.events,
}).logic({
	init: () => ({}),
	update: {
		Changed: ($, { value }) => $.emit(HazelDatePicker.events.Changed({ value })),
	},
})

// ---------------------------------------------------------------------------
// 3. Portable 5-Primitive Hazel Implementations (styled with `hazelStyles`)
// ---------------------------------------------------------------------------

const PortableToggle = screen(ToggleLogic).make({
	view: (h) =>
		h.pressable
			.theme(h.props.theme)
			.group(h.props.group)
			.style(hazelStyles.toggleRow, h.props.style)
			.disabled(h.props.disabled ?? false)
			.selected(h.props.checked)
			.label(h.props.label)
			.on("press", ToggleMsg.Toggled({ checked: !h.props.checked }))
			.children(
				h.text.style(hazelStyles.text({ role: "label" })).children(h.props.label),
				h.box
					.style(hazelStyles.toggleTrack({ checked: h.props.checked }))
					.children(h.box.style(hazelStyles.toggleThumb)),
			),
})

const PortableSheet = screen(SheetLogic).make({
	view: (h) =>
		h.box
			.modal()
			.hidden(!h.props.open)
			.persistent(h.props.persistent ?? false)
			.theme(h.props.theme)
			.group(h.props.group)
			.style(hazelStyles.dialog, h.props.style)
			.on("dismiss", SheetMsg.Dismiss())
			.children(
				!!h.props.title &&
					h.box
						.style(
							hazelStyles.stack({ axis: "horizontal", justify: "between", density: "compact" }),
						)
						.children(
							h.text.style(hazelStyles.text({ role: "title" })).children(h.props.title),
							!h.props.persistent &&
								h.pressable
									.label("Close")
									.style(
										hazelStyles.button({
											variant: "ghost",
											size: "xsmall",
											iconOnly: true,
										}),
									)
									.on("press", SheetMsg.Dismiss())
									.children(h.text("×")),
						),
				h.box.style(hazelStyles.stack({ density: "compact" })).children(h.slots.body),
				h.box.children(h.slots.footer),
			),
})

const PortableMenu = screen(MenuLogic).make({
	view: (h) =>
		h.box
			.disclosure(h.props.label)
			.theme(h.props.theme)
			.group(h.props.group)
			.children(
				h.box.style(hazelStyles.menuPanel, h.props.style).children(
					h.props.entries.map((entry) =>
						h.pressable
							.key(entry.id)
							.label(entry.label)
							.disabled(Boolean(h.props.disabled || entry.disabled))
							.style(hazelStyles.listItem({ destructive: entry.destructive }))
							.on("press", MenuMsg.Pick({ id: entry.id }))
							.children(h.text(entry.label)),
					),
				),
			),
})

const PortableDatePicker = screen(DateLogic).make({
	view: (h) =>
		h.box
			.theme(h.props.theme)
			.group(h.props.group)
			.style(hazelStyles.stack({ density: "snug" }))
			.children(
				h.text.style(hazelStyles.text({ role: "label" })).children(h.props.label),
				h.input
					.kind("date")
					.label(h.props.label)
					.value(h.props.value)
					.min(h.props.min)
					.max(h.props.max)
					.disabled(h.props.disabled ?? false)
					.style(hazelStyles.input, h.props.style)
					.on("change", ({ value }) => DateMsg.Changed({ value })),
			),
})

/** Default portable Hazel controls Layer (styled 5-primitive implementations; works on Web & SwiftUI). */
export const HazelPortableLayer = HostComponent.layer(
	HazelToggle.toLayer(PortableToggle),
	HazelSheet.toLayer(PortableSheet),
	HazelMenu.toLayer(PortableMenu),
	HazelDatePicker.toLayer(PortableDatePicker),
)

// ---------------------------------------------------------------------------
// 4. Apple / SwiftUI Native Vocabulary & Layer (`host.register(...)` in Swift)
// ---------------------------------------------------------------------------

export const HazelAppleElements = extendPrimitives({
	appleToggle: defineElement({
		props: { label: text, checked: flag, disabled: flag },
		events: { change: Schema.Struct({ checked: Schema.Boolean }) },
	}),
	appleSheet: defineElement({
		content: "elements",
		slots: ["footer"],
		props: { open: flag, title: text, persistent: flag },
		events: { dismiss: Schema.Struct({}) },
	}),
	appleMenu: defineElement({
		props: { label: text, entries: value(Schema.Array(HazelMenuEntry)), disabled: flag },
		events: { select: Schema.Struct({ id: Schema.String }) },
	}),
	appleDatePicker: defineElement({
		props: { label: text, value: text, min: text, max: text, disabled: flag },
		events: { change: Schema.Struct({ value: Schema.String }) },
	}),
})

const AppleToggle = HazelAppleElements.component(ToggleLogic).make({
	view: (h) =>
		h.appleToggle
			.theme(h.props.theme)
			.group(h.props.group)
			.style(h.props.style)
			.label(h.props.label)
			.checked(h.props.checked)
			.disabled(h.props.disabled ?? false)
			.on("change", ({ checked }) => ToggleMsg.Toggled({ checked })),
})

const AppleSheet = HazelAppleElements.component(SheetLogic).make({
	view: (h) =>
		h.appleSheet
			.theme(h.props.theme)
			.group(h.props.group)
			.style(h.props.style)
			.open(h.props.open)
			.title(h.props.title)
			.persistent(h.props.persistent ?? false)
			.on("dismiss", SheetMsg.Dismiss())
			.footer(h.slots.footer)
			.children(h.slots.body),
})

const AppleMenu = HazelAppleElements.component(MenuLogic).make({
	view: (h) =>
		h.appleMenu
			.theme(h.props.theme)
			.group(h.props.group)
			.style(h.props.style)
			.label(h.props.label)
			.entries(h.props.entries)
			.disabled(h.props.disabled ?? false)
			.on("select", ({ id }) => MenuMsg.Pick({ id })),
})

const AppleDatePicker = HazelAppleElements.component(DateLogic).make({
	view: (h) =>
		h.appleDatePicker
			.theme(h.props.theme)
			.group(h.props.group)
			.style(h.props.style)
			.label(h.props.label)
			.value(h.props.value)
			.min(h.props.min)
			.max(h.props.max)
			.disabled(h.props.disabled ?? false)
			.on("change", ({ value }) => DateMsg.Changed({ value })),
})

/** Native SwiftUI Hazel controls Layer (pair with `HazelAppleElements.definitions` & Swift `host.register(...)`). */
export const HazelAppleLayer = HostComponent.layer(
	HazelToggle.toLayer(AppleToggle),
	HazelSheet.toLayer(AppleSheet),
	HazelMenu.toLayer(AppleMenu),
	HazelDatePicker.toLayer(AppleDatePicker),
)
