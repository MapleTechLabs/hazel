import type { CustomerSource } from "@hazel/domain/customers"
import type { Html, HtmlBuilder } from "foldkit/html"
import { twMerge } from "tailwind-merge"
import { getBrandfetchIcon } from "@hazel/shared-screens/settings/integrations/catalog"
import { initialsOf as wordInitials } from "../../ui/semantic"
import { providerOf, sourceLabel } from "../providers"

/**
 * Who and where (Foundations › Source Chips, Avatars And Company Logos): data source marks and
 * chips, company logos with an initials fallback, and owner avatars.
 */

// SOURCES

/** The brand mark's image: Brandfetch for providers, Hazel's own icon for Hazel. */
export const sourceLogoSrc = (source: CustomerSource): string =>
	source === "hazel"
		? "/icon.svg"
		: getBrandfetchIcon(providerOf(source).domain, { theme: "light", type: "icon", size: 64 })

const logoImage = <M>(h: HtmlBuilder<M>, source: CustomerSource, className: string): Html =>
	h.img([
		h.Src(sourceLogoSrc(source)),
		h.Alt(""),
		h.Attribute("loading", "lazy"),
		h.Class(twMerge("shrink-0 rounded-sm object-contain", className)),
	])

/** A mark on a tile (timelines, cards): `sm` 32px, `md` 40px. */
export const sourceMark = <M>(
	h: HtmlBuilder<M>,
	source: CustomerSource,
	options: Readonly<{ size?: "xs" | "sm" | "md"; className?: string }> = {},
): Html =>
	h.span(
		[
			h.Class(
				twMerge(
					"inline-flex shrink-0 items-center justify-center rounded-lg bg-secondary",
					options.size === "md"
						? "size-10"
						: options.size === "xs"
							? "size-6 rounded-md"
							: "size-8",
					options.className,
				),
			),
			h.Title(sourceLabel(source)),
		],
		[
			logoImage(
				h,
				source,
				options.size === "md" ? "size-6" : options.size === "xs" ? "size-4" : "size-5",
			),
		],
	)

const chipClassName =
	"inline-flex h-7 items-center gap-1.5 rounded-md border border-border pr-2 pl-1.5 font-medium text-fg text-xs"

/** `[mark] Name`. */
export const sourceChip = <M>(
	h: HtmlBuilder<M>,
	source: CustomerSource,
	options: Readonly<{ label?: string; className?: string }> = {},
): Html =>
	h.span(
		[h.Class(twMerge(chipClassName, options.className))],
		[logoImage(h, source, "size-4"), options.label ?? sourceLabel(source)],
	)

// TINTS

/**
 * Initials tints, picked by a hash of the name so a company keeps its color everywhere: the theme's
 * subtle pairs (brand, sky, emerald, amber, rose), so they follow dark mode and the brand colour.
 */
const TINTS = [
	"bg-primary-subtle text-primary-subtle-fg",
	"bg-info-subtle text-info-subtle-fg",
	"bg-success-subtle text-success-subtle-fg",
	"bg-warning-subtle text-warning-subtle-fg",
	"bg-danger-subtle text-danger-subtle-fg",
	"bg-secondary text-secondary-fg",
] as const

/** FNV-1a, so the tint is stable across sessions and machines. */
export const tintIndex = (name: string): number => {
	let hash = 0x811c9dc5
	for (const char of name.trim().toLowerCase()) {
		hash ^= char.codePointAt(0) ?? 0
		hash = Math.imul(hash, 0x01000193)
	}
	return (hash >>> 0) % TINTS.length
}

/**
 * `Northwind Labs` → `NL`, `kestrel` → `KE`, `` → `?`. Several words take the kit's initials
 * (`ui/semantic`); a company is often one word or `north-wind`, so one word gives two letters, `-_.`
 * split words too, and nothing gives `?` rather than the kit's empty string.
 */
export const initialsOf = (name: string): string => {
	const words = name
		.trim()
		.split(/[\s\-_.]+/)
		.filter((word) => word.length > 0)
	const [first, second] = words
	if (first === undefined) return "?"
	return second === undefined ? first.slice(0, 2).toUpperCase() : wordInitials(words.join(" "))
}

// COMPANY LOGOS

export type LogoSize = "2xs" | "xs" | "sm" | "md" | "lg"

/** 16 · 20 · 28 · 40 · 48px. */
const LOGO_SIZE = {
	"2xs": "size-4 rounded-sm text-3xs",
	xs: "size-5 rounded-sm text-3xs",
	sm: "size-7 rounded-md text-2xs",
	md: "size-10 rounded-lg text-sm",
	lg: "size-12 rounded-xl text-base",
} as const satisfies Record<LogoSize, string>

/** A provider's logo URL, if it is https (anything else, `http:` or `data:` included, shows initials). */
export const safeLogoUrl = (url: string | null | undefined): string | null => {
	if (!url) return null
	try {
		return new URL(url).protocol === "https:" ? url : null
	} catch {
		return null
	}
}

/** The company's logo, else its initials on a tint. Decorative: the name is always next to it. */
export const companyLogo = <M>(
	h: HtmlBuilder<M>,
	options: Readonly<{ name: string; logoUrl?: string | null; size?: LogoSize; className?: string }>,
): Html => {
	const size = LOGO_SIZE[options.size ?? "sm"]
	const logoUrl = safeLogoUrl(options.logoUrl)
	return logoUrl !== null
		? h.img([
				h.Src(logoUrl),
				h.Alt(""),
				h.Attribute("loading", "lazy"),
				h.Attribute("referrerpolicy", "no-referrer"),
				h.Class(twMerge("shrink-0 bg-secondary object-cover", size, options.className)),
			])
		: h.span(
				[
					h.AriaHidden(true),
					h.Class(
						twMerge(
							"inline-flex shrink-0 select-none items-center justify-center font-semibold",
							size,
							TINTS[tintIndex(options.name)],
							options.className,
						),
					),
				],
				// At 16px two letters do not fit: the first one only.
				[options.size === "2xs" ? initialsOf(options.name).slice(0, 1) : initialsOf(options.name)],
			)
}
