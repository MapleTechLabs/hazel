import type { Page } from "playwright"
import { specimenIds } from "../src/gallery/specimens.ts"

/**
 * The screenshot helpers the browser runners share (`test-web.ts`): the runs,
 * opening a gallery page, and a pixel diff of two PNGs.
 *
 * Tolerance: a pixel differs when any RGBA channel differs by more than CHANNEL_TOLERANCE (of 255),
 * and a pair passes when no more than PIXEL_TOLERANCE (0.15%) of its pixels differ and the sizes match.
 * Both sides run in one Chromium with the same fonts, so layout and glyphs match exactly; the slack
 * covers colour rounding and the hashtag icon's stroke ends, which raster differently with the page's
 * other styles (up to 0.102% on CI's light compact `item/selected`). One step of text colour on a row
 * already differs on 3% of pixels.
 */
export const CHANNEL_TOLERANCE = 2
export const PIXEL_TOLERANCE = 0.0015

export const runs = [
	{ theme: "light", sizeClass: "regular", width: 1180 },
	{ theme: "dark", sizeClass: "regular", width: 1180 },
	{ theme: "light", sizeClass: "compact", width: 390 },
	{ theme: "dark", sizeClass: "compact", width: 390 },
] as const

/** The web runner's file name for a case id (`test-web.ts` writes it, `compare-platforms.ts` reads it). */
export const webShotName = (id: string) =>
	`${id.replaceAll("/", "__").replaceAll(/[^A-Za-z0-9._-]/g, "_")}.png`

export interface Diff {
	readonly width: number
	readonly height: number
	readonly differing: number
	readonly maxDelta: number
	readonly diffPng: string
}

/** Diffs two PNGs in the page's canvas (no image library needed); returns the diff as a PNG. */
export const diffInPage = (page: Page, kit: Buffer, hazel: Buffer, channelTolerance: number): Promise<Diff> =>
	page.evaluate(
		async ({ kit, hazel, channelTolerance }) => {
			const load = async (base64: string) =>
				createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
			const [a, b] = await Promise.all([load(kit), load(hazel)])
			const width = Math.max(a.width, b.width)
			const height = Math.max(a.height, b.height)
			const pixels = (image: ImageBitmap) => {
				const canvas = new OffscreenCanvas(width, height)
				const context = canvas.getContext("2d")
				if (context === null) throw new Error("no 2d context")
				context.drawImage(image, 0, 0)
				return context.getImageData(0, 0, width, height).data
			}
			const pa = pixels(a)
			const pb = pixels(b)
			const out = new OffscreenCanvas(width, height)
			const context = out.getContext("2d")
			if (context === null) throw new Error("no 2d context")
			const image = context.createImageData(width, height)
			let differing = 0
			let maxDelta = 0
			for (let i = 0; i < pa.length; i += 4) {
				let delta = 0
				for (let c = 0; c < 4; c++)
					delta = Math.max(delta, Math.abs((pa[i + c] ?? 0) - (pb[i + c] ?? 0)))
				maxDelta = Math.max(maxDelta, delta)
				const gray = ((pa[i] ?? 0) + (pa[i + 1] ?? 0) + (pa[i + 2] ?? 0)) / 3
				if (delta > channelTolerance) {
					differing++
					image.data.set([255, 0, 64, 255], i)
				} else image.data.set([gray, gray, gray, 48], i)
			}
			context.putImageData(image, 0, 0)
			const blob = await out.convertToBlob({ type: "image/png" })
			const bytes = new Uint8Array(await blob.arrayBuffer())
			let binary = ""
			for (const byte of bytes) binary += String.fromCharCode(byte)
			return { width, height, differing, maxDelta, diffPng: btoa(binary) }
		},
		{ kit: kit.toString("base64"), hazel: hazel.toString("base64"), channelTolerance },
	)

export const openGallery = async (page: Page, url: string) => {
	await page.goto(url)
	await page.waitForSelector(`[data-specimen="${specimenIds.at(-1)}"]`, { timeout: 30_000 })
	await page.evaluate(() => document.fonts.ready.then(() => undefined))
	// Transitions finish before a shot (buttons fade colour in on load).
	await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" })
}
