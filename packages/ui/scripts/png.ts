import { inflateSync } from "node:zlib"

/**
 * A PNG as RGBA bytes: enough of the format for the shots the runners write (8 or 16 bits a sample,
 * kept to 8; not interlaced; grey, RGB or RGBA, with or without alpha), in sRGB. A Display P3 shot
 * (a `cICP` chunk, as HazelUI writes some 16-bit references, or an ICC profile by that name alone) is
 * converted; any other colour space is refused, not guessed.
 */
export interface Image {
	readonly width: number
	readonly height: number
	/** RGBA, row by row. */
	readonly data: Uint8Array
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
/** Samples a pixel has, by colour type: grey, RGB, grey and alpha, RGBA. */
const channelsOf = (colorType: number): number | undefined =>
	colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : undefined

/** sRGB's transfer curve, per 8-bit sample: to linear light (a table) and back. */
const LINEAR = Array.from({ length: 256 }, (_, v) => {
	const x = v / 255
	return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
})
const encoded = (linear: number) => {
	const x = Math.min(1, Math.max(0, linear))
	return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055))
}
/** Linear Display P3 to linear sRGB (both D65). */
const P3_TO_SRGB = [
	[1.2249401, -0.2249404, 0],
	[-0.0420569, 1.0420571, 0],
	[-0.0196376, -0.0786361, 1.0982735],
] as const

/** RGBA from Display P3 (sRGB's curve, P3's primaries) to sRGB, in place; out-of-gamut colours clip. */
const p3ToSrgb = (data: Uint8Array) => {
	for (let at = 0; at < data.length; at += 4) {
		const r = LINEAR[data[at] ?? 0] ?? 0
		const g = LINEAR[data[at + 1] ?? 0] ?? 0
		const b = LINEAR[data[at + 2] ?? 0] ?? 0
		for (let c = 0; c < 3; c++) {
			const [mr, mg, mb] = P3_TO_SRGB[c] ?? [0, 0, 0]
			data[at + c] = encoded(mr * r + mg * g + mb * b)
		}
	}
	return data
}

/** `cICP`'s colour primaries and transfer: sRGB (1, 13) as is, Display P3 (12, 13) converted. */
const colourSpaceOf = (primaries: number, transfer: number): "srgb" | "p3" => {
	if (transfer === 13 && primaries === 1) return "srgb"
	if (transfer === 13 && primaries === 12) return "p3"
	throw new Error(`unsupported PNG colour space (cICP primaries ${primaries}, transfer ${transfer})`)
}

/**
 * An ICC profile's colour space, where a shot names one with no `cICP` or `sRGB` chunk beside it:
 * only the profiles the runners write, by name. Core Graphics' grey gamma 2.2 (HazelUI's grey
 * shots) is read as sRGB, whose curve it tracks to within a sample's rounding at 8 bits.
 */
const iccSpaceOf = (name: string): "srgb" | "p3" => {
	if (name === "kCGColorSpaceDisplayP3") return "p3"
	if (name === "kCGColorSpaceSRGB" || name === "kCGColorSpaceGenericGrayGamma2_2") return "srgb"
	throw new Error(`unsupported PNG colour space (ICC profile ${JSON.stringify(name)})`)
}

const paeth = (a: number, b: number, c: number) => {
	const p = a + b - c
	const pa = Math.abs(p - a)
	const pb = Math.abs(p - b)
	const pc = Math.abs(p - c)
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

export const decodePng = (file: Uint8Array): Image => {
	if (!SIGNATURE.every((byte, i) => file[i] === byte)) throw new Error("not a PNG")
	const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
	let offset = 8
	let width = 0
	let height = 0
	let colorType = -1
	let depth = 8
	let space: "srgb" | "p3" = "srgb"
	// A profile only counts where no `cICP` or `sRGB` chunk says the space outright.
	let tagged = false
	let profile: string | undefined
	const chunks: Array<Uint8Array> = []
	while (offset < file.length) {
		const length = view.getUint32(offset)
		const type = String.fromCharCode(...file.subarray(offset + 4, offset + 8))
		const body = file.subarray(offset + 8, offset + 8 + length)
		if (type === "IHDR") {
			width = view.getUint32(offset + 8)
			height = view.getUint32(offset + 12)
			depth = body[8] ?? 0
			colorType = body[9] ?? -1
			if ((depth !== 8 && depth !== 16) || body[12] !== 0 || channelsOf(colorType) === undefined)
				throw new Error(
					`unsupported PNG (depth ${depth}, colour type ${colorType}, interlace ${body[12]})`,
				)
		} else if (type === "cICP") {
			space = colourSpaceOf(body[0] ?? 0, body[1] ?? 0)
			tagged = true
		} else if (type === "sRGB") tagged = true
		else if (type === "iCCP") profile = Buffer.from(body.subarray(0, body.indexOf(0))).toString("latin1")
		else if (type === "IDAT") chunks.push(body)
		else if (type === "IEND") break
		offset += 12 + length
	}
	if (!tagged && profile !== undefined) space = iccSpaceOf(profile)
	const channels = channelsOf(colorType) ?? 4
	const raw = inflateSync(Buffer.concat(chunks))
	// Filters work on bytes, a pixel's worth back (`step`); a 16-bit sample keeps its high byte.
	const bytes = depth / 8
	const step = channels * bytes
	const stride = width * step
	const unfiltered = new Uint8Array(stride * height)
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)]
		const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
		const row = y * stride
		for (let x = 0; x < stride; x++) {
			const left = x >= step ? (unfiltered[row + x - step] ?? 0) : 0
			const up = y > 0 ? (unfiltered[row - stride + x] ?? 0) : 0
			const upLeft = y > 0 && x >= step ? (unfiltered[row - stride + x - step] ?? 0) : 0
			const value = line[x] ?? 0
			const predicted =
				filter === 1
					? left
					: filter === 2
						? up
						: filter === 3
							? (left + up) >> 1
							: filter === 4
								? paeth(left, up, upLeft)
								: 0
			unfiltered[row + x] = (value + predicted) & 0xff
		}
	}
	const pixels = bytes === 1 ? unfiltered : unfiltered.filter((_, i) => i % 2 === 0)
	const inSrgb = (image: Image): Image =>
		space === "p3" ? { ...image, data: p3ToSrgb(image.data) } : image
	if (channels === 4) return inSrgb({ width, height, data: pixels })
	const data = new Uint8Array(width * height * 4)
	for (let i = 0; i < width * height; i++) {
		const at = i * channels
		const grey = channels <= 2
		data[i * 4] = pixels[at] ?? 0
		data[i * 4 + 1] = grey ? (pixels[at] ?? 0) : (pixels[at + 1] ?? 0)
		data[i * 4 + 2] = grey ? (pixels[at] ?? 0) : (pixels[at + 2] ?? 0)
		data[i * 4 + 3] =
			channels === 2 ? (pixels[at + 1] ?? 255) : channels === 4 ? (pixels[at + 3] ?? 255) : 255
	}
	return inSrgb({ width, height, data })
}
