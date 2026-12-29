import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { crc32, deflateSync } from "node:zlib"
import { describe, expect, it, vi } from "vitest"
import { expectedCases, tagPages } from "./fixture-matrix.ts"
import { runs, webShotName } from "./shoot.ts"
import {
	type Allowlist,
	comparePlatforms,
	iosName,
	pairDrift,
	updatedKnown,
	verdictOf,
} from "./compare-platforms.ts"
import { decodePng, type Image } from "./png.ts"

it("matches Swift Character boundaries in native capture names", () => {
	expect(iosName("channelIcon/default.emoji-🧑🏽‍🚀")).toBe("default.emoji-_")
	expect(iosName("text/space e\u0301/🧪")).toBe("space____")
})

it("puts every case on exactly one page, with its whole tag", () => {
	const cases = expectedCases()
	const pages = tagPages(cases, 40)
	expect(pages.flat()).toEqual([...new Set(cases.map((c) => c.tag))])
	expect(pages.length).toBeGreaterThan(1)

	const sized = [..."aabbbc"].map((tag) => ({ tag }))
	expect(tagPages(sized, 3)).toEqual([["a"], ["b"], ["c"]])
	expect(tagPages(sized, 5)).toEqual([["a", "b"], ["c"]])
	// More cases than a page holds: the tag still stays whole.
	expect(tagPages(sized, 1)).toEqual([["a"], ["b"], ["c"]])
	expect(tagPages([], 3)).toEqual([])
})

/**
 * A PNG of `image` (8-bit RGBA, no filters): what the runners write, built here; `cicp` tags its
 * colour space, `icc` names an ICC profile (its data a stub: only the name is read).
 */
const encodePng = (
	image: Image,
	cicp?: readonly [primaries: number, transfer: number],
	icc?: string,
): Uint8Array => {
	const chunk = (type: string, body: Uint8Array) => {
		const out = Buffer.alloc(12 + body.length)
		out.writeUInt32BE(body.length, 0)
		out.write(type, 4, "latin1")
		out.set(body, 8)
		out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length)
		return out
	}
	const header = Buffer.alloc(13)
	header.writeUInt32BE(image.width, 0)
	header.writeUInt32BE(image.height, 4)
	header.set([8, 6, 0, 0, 0], 8)
	const rows = Buffer.alloc((image.width * 4 + 1) * image.height)
	for (let y = 0; y < image.height; y++)
		rows.set(
			image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4),
			y * (image.width * 4 + 1) + 1,
		)
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", header),
		...(icc === undefined
			? []
			: [
					chunk(
						"iCCP",
						Buffer.concat([
							Buffer.from(icc, "latin1"),
							Buffer.from([0, 0]),
							deflateSync(Buffer.alloc(4)),
						]),
					),
				]),
		...(cicp === undefined ? [] : [chunk("cICP", new Uint8Array([cicp[0], cicp[1], 0, 1]))]),
		chunk("IDAT", deflateSync(rows)),
		chunk("IEND", new Uint8Array(0)),
	])
}

/** A white `width` by `height` shot with a dark block at (x, y) of `size`, padded by `pad`. */
const shot = (
	width: number,
	height: number,
	block: { x: number; y: number; size: number },
	pad = 0,
): Image => {
	const w = width + pad * 2
	const h = height + pad * 2
	const data = new Uint8Array(w * h * 4).fill(255)
	for (let y = 0; y < block.size; y++)
		for (let x = 0; x < block.size; x++)
			data.set([40, 40, 40, 255], ((pad + block.y + y) * w + pad + block.x + x) * 4)
	return { width: w, height: h, data }
}

describe("compare-platforms", () => {
	const base = shot(160, 80, { x: 16, y: 16, size: 48 })

	it("keeps all pairs and fails without updating the baseline when a page throws", () => {
		const folder = mkdtempSync(resolve(tmpdir(), "hazel-comparison-"))
		const webShots = resolve(folder, "web")
		const capture = resolve(folder, "native")
		const allowlistFile = resolve(folder, "allowlist.json")
		const options = { webShots, capture, allowlistFile }
		const tag = "typingIndicator"
		const fixtures = expectedCases(undefined, tag)
		const png = encodePng(base)
		const errors = vi.spyOn(console, "error").mockImplementation(() => {})
		try {
			mkdirSync(resolve(capture, tag), { recursive: true })
			const report = runs.flatMap(({ theme, sizeClass }) => {
				const run = theme + "-" + sizeClass
				const dir = resolve(webShots, run)
				mkdirSync(dir, { recursive: true })
				return fixtures.map(({ id }) => {
					writeFileSync(resolve(dir, webShotName(id)), png)
					writeFileSync(resolve(capture, tag, iosName(id) + "." + run + ".png"), png)
					return { run, id, outcome: "pass", detail: "drawn" }
				})
			})
			writeFileSync(resolve(webShots, "scope.json"), JSON.stringify({ tags: tag, capture }))
			const page = {
				run: "light-compact",
				id: "(page)",
				outcome: "fail",
				detail: "synthetic page error",
			}
			const input = resolve(webShots, "report.json")
			writeFileSync(input, JSON.stringify([...report, page]))
			for (const update of [false, true]) {
				expect(comparePlatforms({ ...options, update })).toBe(1)
				const result = JSON.parse(readFileSync(resolve(webShots, "cross-platform.json"), "utf8"))
				expect(result.pairs).toHaveLength(report.length)
				expect(result.pageErrors).toEqual([page])
				expect(existsSync(allowlistFile)).toBe(false)
			}
			expect(errors).toHaveBeenCalledWith("FAIL light-compact (page): synthetic page error")
			writeFileSync(input, JSON.stringify(report))
			expect(comparePlatforms({ ...options, update: false })).toBe(0)
			expect(
				JSON.parse(readFileSync(resolve(webShots, "cross-platform.json"), "utf8")).pageErrors,
			).toEqual([])
		} finally {
			errors.mockRestore()
			rmSync(folder, { recursive: true, force: true })
		}
	})

	it("decodes what it encodes", () => {
		const decoded = decodePng(encodePng(base))
		expect([decoded.width, decoded.height]).toEqual([160, 80])
		expect(decoded.data).toEqual(base.data)
	})

	it("reads a Display P3 shot as sRGB, and refuses a colour space it does not know", () => {
		const pixel = (rgb: readonly [number, number, number]): Image => ({
			width: 1,
			height: 1,
			data: new Uint8Array([...rgb, 255]),
		})
		// Grey is the same in both; P3's pure red is past sRGB's gamut, so it clips to sRGB's red.
		expect([...decodePng(encodePng(pixel([128, 128, 128]), [12, 13])).data]).toEqual([128, 128, 128, 255])
		expect([...decodePng(encodePng(pixel([255, 0, 0]), [12, 13])).data]).toEqual([255, 0, 0, 255])
		// P3's (200, 100, 50) is sRGB's (215, 93, 31): the same colour in other numbers.
		expect([...decodePng(encodePng(pixel([200, 100, 50]), [12, 13])).data]).toEqual([215, 93, 31, 255])
		expect([...decodePng(encodePng(pixel([200, 100, 50]), [1, 13])).data]).toEqual([200, 100, 50, 255])
		expect(() => decodePng(encodePng(pixel([200, 100, 50]), [9, 16]))).toThrow("colour space")
		// With no `cICP`, a profile names the space: P3 converts, grey gamma 2.2 reads as is, an
		// unknown one is refused.
		const icc = (name: string) => decodePng(encodePng(pixel([200, 100, 50]), undefined, name)).data
		expect([...icc("kCGColorSpaceDisplayP3")]).toEqual([215, 93, 31, 255])
		expect([...icc("kCGColorSpaceGenericGrayGamma2_2")]).toEqual([200, 100, 50, 255])
		expect(() => icc("Adobe RGB (1998)")).toThrow("ICC profile")
		// `cICP` beside a profile wins: the shots HazelUI writes carry both.
		expect([
			...decodePng(encodePng(pixel([200, 100, 50]), [1, 13], "kCGColorSpaceDisplayP3")).data,
		]).toEqual([200, 100, 50, 255])
	})

	it("finds no drift between a shot and itself, or the same shot with a margin", () => {
		expect(pairDrift(base, base, 255).drift).toBe(0)
		expect(pairDrift(base, shot(160, 80, { x: 16, y: 16, size: 48 }, 16), 255).drift).toBe(0)
	})

	it("forgives a cell of offset (4 pt) but not a moved block", () => {
		/** An anchor at the top left (the margin stays white), and a block at `x`. */
		const pair = (x: number) => {
			const image = shot(240, 80, { x: 0, y: 0, size: 16 }, 8)
			for (let y = 0; y < 48; y++)
				for (let i = 0; i < 48; i++)
					image.data.set([40, 40, 40, 255], ((8 + 24 + y) * 256 + 8 + x + i) * 4)
			return image
		}
		expect(pairDrift(pair(32), pair(40), 255).drift).toBe(0)
		expect(pairDrift(pair(32), pair(160), 255).drift).toBeGreaterThan(0.05)
	})

	it("ignores a step of colour rounding but not a different colour", () => {
		const map = (f: (value: number) => number): Image => ({ ...base, data: base.data.map(f) })
		expect(
			pairDrift(
				base,
				map((v) => Math.min(255, v + 3)),
				255,
			).drift,
		).toBe(0)
		expect(
			pairDrift(
				base,
				map((v) => (v === 40 ? 200 : v)),
				255,
			).drift,
		).toBeGreaterThan(0.2)
	})

	it("compares a shot thinner than one cell (a rule) instead of skipping it", () => {
		/** A `width` by `height` bar of `grey`, with a white margin. */
		const bar = (width: number, height: number, grey: number): Image => {
			const image = shot(width, height, { x: 0, y: 0, size: 0 }, 8)
			for (let y = 0; y < height; y++)
				for (let x = 0; x < width; x++)
					image.data.set([grey, grey, grey, 255], ((8 + y) * (width + 16) + 8 + x) * 4)
			return image
		}
		expect(pairDrift(bar(200, 4, 40), bar(200, 4, 40), 255).drift).toBe(0)
		expect(pairDrift(bar(4, 200, 40), bar(4, 200, 40), 255).drift).toBe(0)
		expect(pairDrift(bar(200, 1, 40), bar(200, 1, 200), 255).drift).toBeGreaterThan(0.5)
	})

	it("counts the height one side lacks, and two empty shots as equal", () => {
		const short = shot(64, 64, { x: 0, y: 0, size: 64 }, 8)
		const tall = shot(64, 128, { x: 0, y: 0, size: 64 }, 8)
		for (let y = 8 + 64; y < 8 + 128; y++)
			for (let x = 8; x < 8 + 64; x++) tall.data.set([40, 40, 40, 255], (y * 80 + x) * 4)
		expect(pairDrift(short, tall, 255).drift).toBeCloseTo(0.5, 1)
		const blank = shot(32, 32, { x: 0, y: 0, size: 0 })
		expect(pairDrift(blank, shot(8, 8, { x: 0, y: 0, size: 0 }), 255).drift).toBe(0)
	})
})

describe("updatedKnown", () => {
	const allowlist: Allowlist = {
		tolerance: 0.2,
		margin: 0.05,
		known: {
			"a/button/primary": { drift: 0.4, note: "iOS clamps the amber" },
			"a/badge/count": { drift: 0.3 },
			"b/lightbox/author": { drift: 0.5, note: "no caption on iOS yet" },
		},
	}

	it("re-records the measured pairs, drops the ones that match now, and keeps the unmeasured", () => {
		// A `--lane a` run: it measured the button and the badge, not the lightbox.
		const known = updatedKnown(allowlist, [
			{ key: "a/button/primary", drift: 0.35 },
			{ key: "a/badge/count", drift: 0.1 },
			{ key: "a/card/plain", drift: 0.25 },
		])
		expect(known).toEqual({
			"a/button/primary": { drift: 0.35, note: "iOS clamps the amber" },
			"a/card/plain": { drift: 0.25 },
			"b/lightbox/author": { drift: 0.5, note: "no caption on iOS yet" },
		})
	})
})

describe("verdictOf", () => {
	const allowlist: Allowlist = {
		tolerance: 0.2,
		margin: 0.05,
		known: { "a/button/primary": { drift: 0.4 }, "a/badge/count": { drift: 0.3 } },
	}

	it("fails a new pair past the tolerance and a known one past its drift and margin", () => {
		const { failures, fixed } = verdictOf(allowlist, [
			{ key: "a/card/plain", drift: 0.25 },
			{ key: "a/card/quiet", drift: 0.1 },
			{ key: "a/button/primary", drift: 0.44 },
			{ key: "a/badge/count", drift: 0.36 },
		])
		expect(failures).toEqual([
			"new drift a/card/plain: 0.25 (tolerance 0.2)",
			"worse a/badge/count: 0.36, known 0.3 (margin 0.05)",
		])
		expect(fixed).toEqual([])
	})

	it("compares at the recorded precision, so the margin's own boundary passes", () => {
		const recorded: Allowlist = { ...allowlist, known: { "a/chart/default": { drift: 0.291 } } }
		// 0.291 + 0.05 is 0.34099999999999997 in floating point: 0.341 is still within the margin.
		expect(verdictOf(recorded, [{ key: "a/chart/default", drift: 0.341 }]).failures).toEqual([])
		expect(verdictOf(recorded, [{ key: "a/chart/default", drift: 0.342 }]).failures).toHaveLength(1)
		expect(verdictOf(allowlist, [{ key: "a/card/plain", drift: 0.2 }]).failures).toEqual([])
	})

	it("names a known pair that matches now", () => {
		const { failures, fixed } = verdictOf(allowlist, [{ key: "a/badge/count", drift: 0.1 }])
		expect(failures).toEqual([])
		expect(fixed).toEqual(["a/badge/count: 0.1, known 0.3"])
	})

	it("fails when nothing was compared, so a drift in the shot names cannot pass it", () => {
		expect(verdictOf(allowlist, []).failures).toHaveLength(1)
	})
})

it("rejects a translated control, a missing right side, and two different flat fills", () => {
	const base = shot(240, 80, { x: 16, y: 16, size: 48 })
	const moved = shot(240, 80, { x: 148, y: 16, size: 48 })
	const solid = shot(240, 80, { x: 0, y: 0, size: 0 })
	const dark = { ...solid, data: solid.data.map((_, i) => (i % 4 === 3 ? 255 : 24)) }
	const extra = shot(240, 80, { x: 16, y: 16, size: 48 })
	for (let y = 16; y < 64; y++)
		for (let x = 150; x < 210; x++) extra.data.set([40, 40, 40, 255], (y * 240 + x) * 4)
	for (const [a, b] of [
		[base, moved],
		[base, extra],
		[solid, dark],
	] as const) {
		expect(pairDrift(a, b, 255).drift).toBeGreaterThan(0.2)
		expect(pairDrift(b, a, 255).drift).toBe(pairDrift(a, b, 255).drift)
	}
})

it("retains the origin when text rounding changes the frame within a column", () => {
	const first = shot(242, 80, { x: 16, y: 16, size: 48 })
	const second = shot(244, 80, { x: 148, y: 16, size: 48 })
	expect(pairDrift(first, second, 255).drift).toBeGreaterThan(0.2)
	expect(pairDrift(second, first, 255).drift).toBeGreaterThan(0.2)
})
