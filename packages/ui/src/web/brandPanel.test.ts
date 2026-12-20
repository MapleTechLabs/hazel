// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { BrandPanel } from "../extensions/BrandPanel.ts"
import { makeWebExtensions, validateWebExtensions } from "./extensions.ts"
import { hazelExtensions, hazelExtensionsLayer } from "./primitives.ts"
import { pictureAt } from "./primitives/structure/brandPanel.ts"

describe("BrandPanel on the web", () => {
	it.effect("is registered, and picks the season and time of day's picture", () =>
		Effect.gen(function* () {
			yield* validateWebExtensions([BrandPanel]).pipe(Effect.provide(hazelExtensionsLayer()))
			expect(pictureAt(new Date(2026, 10, 26, 15))).toBe("autumn-day.webp")
			expect(pictureAt(new Date(2026, 0, 2, 22))).toBe("winter-night.webp")
			expect(pictureAt(new Date(2026, 3, 2, 5))).toBe("spring-night.webp")
		}),
	)

	it.effect("draws the picture, the logo home and the tagline card, which hides without a tagline", () =>
		Effect.gen(function* () {
			const extensions = yield* makeWebExtensions(hazelExtensions)
			const surface = document.createElement("div")
			const props = { pictures: "/images/onboarding", homeHref: "/", tagline: "Calm" }
			expect(extensions.mount(surface, "BrandPanel", props, () => false)).toBeDefined()
			const picture = surface.querySelector<HTMLImageElement>('[data-ts-part="picture"]')
			expect(picture?.getAttribute("src")).toMatch(
				/^\/images\/onboarding\/(spring|summer|autumn|winter)-(day|night)\.webp$/,
			)
			expect(surface.querySelector('[data-ts-part="home"]')?.getAttribute("href")).toBe("/")
			expect(surface.querySelector('[data-ts-part="tagline"]')?.textContent).toBe("Calm")
			extensions.mount(surface, "BrandPanel", { ...props, tagline: null }, () => false)
			expect(surface.querySelector<HTMLElement>('[data-ts-part="card"]')?.hidden).toBe(true)
		}),
	)
})
