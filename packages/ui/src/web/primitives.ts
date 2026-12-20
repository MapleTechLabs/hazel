/// <reference types="vite/client" />
import { primitives } from "@mapletechlabs/tessera/ui/web/defaults"
import { webIconsLayer } from "@mapletechlabs/tessera/ui/web/icons"
import { makeRegistryResult, type WebPrimitive, WebPrimitives } from "@mapletechlabs/tessera/web/primitives"
import { Layer, Result } from "effect"
import { hazelLayouts, hazelStyles } from "../style/hazel.ts"
import { type WebExtensionBinding, webExtensionsLayer } from "./extensions.ts"
import { iconSvgs } from "./icons.generated.ts"
import { applyWebStyle, type HazelBrandedStyle } from "./style.ts"

export type { Events, Primitive } from "./primitives/define.ts"
export { WebPrimitives }

const pick = <const T extends readonly string[]>(allowed: T, value: unknown): T[number] | undefined =>
	typeof value === "string" && (allowed as readonly string[]).includes(value)
		? (value as T[number])
		: undefined

const bool = (value: unknown): boolean | undefined => (typeof value === "boolean" ? value : undefined)

const FRAME_SURFACES = [
	"none",
	"flush",
	"card",
	"inset",
	"muted",
	"overlay",
	"danger",
	"hint",
	"tile",
	"row",
] as const
const STACK_AXES = ["vertical", "horizontal", "reflow"] as const
const STACK_DENSITIES = ["none", "tight", "snug", "compact", "cozy", "regular", "loose", "relaxed"] as const
const STACK_ALIGNS = ["start", "center", "end", "stretch"] as const
const STACK_INSETS = ["none", "page", "bar"] as const
const AVATAR_SIZES = [
	"xxsmall",
	"xsmall",
	"small",
	"inline",
	"regular",
	"row",
	"medium",
	"large",
	"xlarge",
] as const
const AVATAR_CORNERS = ["auto", "round", "square"] as const
const BUTTON_VARIANTS = [
	"primary",
	"secondary",
	"outline",
	"ghost",
	"quiet",
	"dashed",
	"warning",
	"danger",
	"chip",
	"filter",
	"tag",
] as const
const BUTTON_SIZES = ["xsmall", "small", "toolbar", "regular", "large"] as const
const BADGE_TONES = ["neutral", "accent", "success", "warning", "danger", "info"] as const
const BADGE_APPEARANCES = ["solid", "outline", "quiet", "quietOutline", "plain"] as const
const BADGE_SIZES = ["small", "regular", "large"] as const
const TEXT_ROLES = [
	"body",
	"label",
	"caption",
	"tiny",
	"micro",
	"title",
	"headline",
	"display",
	"stat",
	"code",
	"kbd",
	"overline",
] as const
const TEXT_TONES = [
	"default",
	"inherit",
	"onPrimary",
	"onDanger",
	"onSuccess",
	"onWarning",
	"muted",
	"subtle",
	"accent",
	"warning",
	"info",
	"danger",
	"success",
] as const
const LINK_TONES = ["accent", "muted", "inline"] as const

type StyleResolver = (props: ReadonlyMap<string, unknown>) => HazelBrandedStyle | undefined

const hazelPrimitiveStyles = new Map<string, StyleResolver>([
	["frame", (props) => hazelStyles.frame({ surface: pick(FRAME_SURFACES, props.get("surface")) })],
	[
		"stack",
		(props) =>
			hazelStyles.stack({
				axis: pick(STACK_AXES, props.get("axis")),
				density: pick(STACK_DENSITIES, props.get("density")),
				align: pick(STACK_ALIGNS, props.get("align")),
				wrap: bool(props.get("wrap")),
				inset: pick(STACK_INSETS, props.get("inset")),
				regularOnly: bool(props.get("regularOnly")),
			}),
	],
	["spacer", () => hazelLayouts.grow],
	[
		"avatar",
		(props) =>
			hazelStyles.avatar({
				size: pick(AVATAR_SIZES, props.get("size")),
				corners: pick(AVATAR_CORNERS, props.get("corners")),
			}),
	],
	[
		"button",
		(props) =>
			hazelStyles.button({
				variant: pick(BUTTON_VARIANTS, props.get("variant")),
				size: pick(BUTTON_SIZES, props.get("size")),
				iconOnly: bool(props.get("iconOnly")),
				circle: bool(props.get("circle")),
			}),
	],
	[
		"badge",
		(props) =>
			hazelStyles.badge({
				tone: pick(BADGE_TONES, props.get("tone")),
				appearance: pick(BADGE_APPEARANCES, props.get("appearance")),
				size: pick(BADGE_SIZES, props.get("size")),
				pill: bool(props.get("pill")),
			}),
	],
	["banner", (props) => hazelStyles.banner({ tone: pick(BADGE_TONES, props.get("tone")) })],
	[
		"text",
		(props) =>
			hazelStyles.text({
				role: pick(TEXT_ROLES, props.get("role")),
				tone: pick(TEXT_TONES, props.get("tone")),
				strong: bool(props.get("strong")),
				numeric: bool(props.get("numeric")),
				truncate: bool(props.get("truncate")),
			}),
	],
	["link", (props) => hazelStyles.link({ tone: pick(LINK_TONES, props.get("tone")) })],
	["codeBlock", () => hazelStyles.codeBlock],
	["emptyState", () => hazelStyles.emptyState],
])

const withHazelStyle = (base: WebPrimitive, resolve: StyleResolver): WebPrimitive => ({
	...base,
	create: (context) => {
		const state = new Map<string, unknown>(context.props ? Object.entries(context.props) : [])
		const primitive = base.create(context)
		const apply = () => {
			applyWebStyle(primitive.outer, resolve(state))
		}
		apply()
		return {
			...primitive,
			get events() {
				return primitive.events
			},
			set events(next) {
				primitive.events = next
			},
			set: (name, value) => {
				state.set(name, value)
				primitive.set(name, value)
				apply()
			},
		}
	},
})

// Load Hazel's product renderers and extension bindings alongside the shared set.
const modules = import.meta.glob<{
	readonly primitive?: WebPrimitive
	readonly extension?: WebExtensionBinding
}>("./primitives/*/*.ts", {
	eager: true,
})

const rawPrimitives: ReadonlyArray<WebPrimitive> = [
	...primitives,
	...Object.values(modules).flatMap(({ primitive }) => (primitive ? [primitive] : [])),
]

export const hazelPrimitives: ReadonlyArray<WebPrimitive> = rawPrimitives.map((base) => {
	const resolver = hazelPrimitiveStyles.get(base.key)
	return resolver ? withHazelStyle(base, resolver) : base
})

export const hazelExtensions: ReadonlyArray<WebExtensionBinding> = Object.values(modules).flatMap(
	({ extension }) => (extension ? [extension] : []),
)

export const registry = Result.getOrThrow(makeRegistryResult(hazelPrimitives))
export const { create, primitiveOf, release, implemented, isImplemented } = registry

export const hazelPrimitivesLayer: Layer.Layer<never> = Layer.succeed(WebPrimitives, registry)

export const hazelIconsLayer = (options?: { readonly document?: Document }) =>
	webIconsLayer(iconSvgs, options)

export const hazelExtensionsLayer = (extra: ReadonlyArray<WebExtensionBinding> = []) =>
	webExtensionsLayer([...hazelExtensions, ...extra])
