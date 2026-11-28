import type { PageFixture } from "../page-fixture"
import { generalMessageRows, orgId } from "../snapshot"

/**
 * `#general` with photos on its last message (the lightbox's morph, `docs/hazel-ui-screens/phase4/
 * lightbox-morph/`): three pictures as data URLs, so the offline build draws them with no network,
 * each with a band and a mark so the frames of a morph show where its crop and corners are.
 */
const picture = (from: string, to: string, label: string, width: number, height: number) =>
	`data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
			`<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
			`<rect width="100%" height="100%" fill="url(#g)"/>` +
			`<circle cx="${width * 0.78}" cy="${height * 0.28}" r="${Math.min(width, height) * 0.12}" fill="white" fill-opacity="0.85"/>` +
			`<rect y="${height * 0.72}" width="100%" height="${height * 0.1}" fill="black" fill-opacity="0.18"/>` +
			`<text x="${width * 0.06}" y="${height * 0.6}" font-family="sans-serif" font-weight="700" font-size="${height * 0.22}" fill="white">${label}</text>` +
			`</svg>`,
	)}`

const photos = [
	{ name: "harbour.png", url: picture("#2563eb", "#7c3aed", "Harbour", 1600, 1000) },
	{ name: "forest.png", url: picture("#059669", "#0ea5e9", "Forest", 1000, 1300) },
	{ name: "dunes.png", url: picture("#f59e0b", "#ef4444", "Dunes", 1400, 900) },
]

const fixture: PageFixture = {
	seed: (server) => {
		const last = generalMessageRows.at(-1)
		if (last === undefined) return
		server.write(
			"channel",
			last.channelId,
			"attachments",
			photos.map((photo, index) => ({
				id: `00000000-0000-4000-8000-0000000e${String(index).padStart(4, "0")}`,
				organizationId: orgId,
				channelId: last.channelId,
				messageId: last.id,
				fileName: photo.name,
				fileSize: 240_000 + index * 31_000,
				externalUrl: photo.url,
				uploadedBy: last.authorId,
				status: "complete",
				uploadedAt: last.createdAt,
				deletedAt: null,
			})),
		)
	},
}

export default fixture
