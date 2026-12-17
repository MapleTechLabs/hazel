import { iconSvgs } from "../web/icons.generated.ts"
import { applyTheme } from "./page.ts"
import {
	type BadgeSpec,
	badges,
	type ButtonSpec,
	buttons,
	type IconName,
	type ItemSpec,
	sections,
} from "./specimens.ts"

/**
 * The hazel side: plain DOM in the structure the web host builds (`src/web/primitives.ts`: `data-ts`,
 * `data-ts-part`, `data-ts-slot`, option and state attributes), styled only by the generated `tokens.css`.
 */

/** The web's own icon, from the generated markup (`src/web/icons.generated.ts`). */
const icon = (name: IconName, attributes: Readonly<Record<string, string>>): Element => {
	const holder = document.createElement("div")
	holder.innerHTML = iconSvgs[name]
	const element = holder.firstElementChild
	if (element === null) throw new Error(`The ${name} icon has no element`)
	for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
	return element
}

const el = (
	tag: string,
	attributes: Readonly<Record<string, string | boolean | undefined>>,
	children: ReadonlyArray<Node | string> = [],
): HTMLElement => {
	const element = document.createElement(tag)
	for (const [key, value] of Object.entries(attributes)) {
		if (value === undefined || value === false) continue
		element.setAttribute(key, value === true ? "" : value)
	}
	element.append(...children)
	return element
}

/** An item: its control (a link, or a button when selected) holds the content parent and the title. */
const item = (spec: ItemSpec) =>
	el(
		"div",
		{
			"data-ts": "item",
			"data-specimen": spec.id,
			"data-selected": spec.selected,
			"data-emphasized": spec.emphasized,
			"data-linked": !spec.selected,
		},
		[
			el(
				spec.selected ? "button" : "a",
				{
					"data-ts-part": "control",
					type: spec.selected ? "button" : undefined,
					href: spec.selected ? undefined : "#",
					"aria-current": spec.selected ? "page" : undefined,
				},
				[
					el("span", { "data-ts-part": "content" }, [
						el("span", { "data-ts": "slot", "data-ts-slot": "leading", "data-name": "leading" }, [
							icon(spec.icon, { "data-ts": "icon", "aria-hidden": "true" }),
						]),
					]),
					el("span", { "data-ts-part": "title" }, [spec.title]),
				],
			),
		],
	)

const button = (spec: ButtonSpec) =>
	el(
		"button",
		{
			type: "button",
			"data-ts": "button",
			"data-specimen": spec.id,
			"data-variant": spec.variant,
			"data-size": spec.size,
			"data-icon-only": spec.iconOnly,
			"data-circle": spec.circle,
			"data-disabled": spec.disabled,
			"data-loading": spec.loading,
			"data-selected": spec.selected,
			"aria-pressed": spec.variant === "chip" ? String(spec.selected ?? false) : undefined,
			disabled: spec.disabled,
		},
		[
			...(spec.icon ? [icon(spec.icon, { "data-ts-part": "icon", "aria-hidden": "true" })] : []),
			...(spec.label ? [el("span", { "data-ts-part": "label" }, [spec.label])] : []),
		],
	)

const badge = (spec: BadgeSpec) =>
	el(
		"span",
		{
			"data-ts": "badge",
			"data-specimen": spec.id,
			"data-tone": spec.tone,
			"data-style": spec.style,
			"data-size": spec.size,
			"data-pill": spec.pill,
		},
		[spec.label],
	)

applyTheme()
const app = document.getElementById("app")
if (app === null) throw new Error("hazel.html has no #app")
app.append(
	el(
		"div",
		{ class: "frames" },
		sections.map((section) =>
			el("div", { class: "frame-sidebar", "data-specimen": section.id }, [
				el("section", { "data-ts": "section", "aria-label": section.title }, [
					el("h2", { "data-ts-part": "title" }, [section.title]),
					el("div", { "data-ts-part": "content" }, section.items.map(item)),
				]),
			]),
		),
	),
	el(
		"div",
		{ class: "frames frame-buttons" },
		buttons.map((spec) => el("div", { class: "frame-button" }, [button(spec)])),
	),
	el(
		"div",
		{ class: "frames frame-buttons" },
		badges.map((spec) => el("div", { class: "frame-button" }, [badge(spec)])),
	),
)
document.documentElement.dataset.ready = "true"
