import { ClientDataConfig, HazelApiClientLayer, Session } from "@hazel/client-data"
import { OrganizationId } from "@hazel/schema"
import { AvatarCropper } from "@hazel/shared-screens/my-settings/platform"
import { EmojiFiles } from "@hazel/shared-screens/settings/pages/custom-emojis/emoji-files"
import { ImageUploads } from "@hazel/shared-screens/settings/shared/upload"
import { Effect, Exit, Fiber, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { avatarCropperLayer, emojiFilesLayer, imageUploadsLayer } from "./photos"

interface FakeImage {
	handle: string
	name: string
	type: string
	size: number
	url: string
	width?: number
	height?: number
}

type Done = (image: FakeImage | null, error: string | null) => void

const image = (handle: string, type: string, size = 1000): FakeImage => ({
	handle,
	name: `${handle}.${type.split("/")[1]}`,
	type,
	size,
	url: `file:///tmp/${handle}`,
	width: 800,
	height: 600,
})

let next: FakeImage | null = null
let pickError: string | null = null
/** A pick left open (the picker still up): the test answers it later. */
let holdPick = false
let heldPick: Done | null = null
let putStatus = 200
const log: Array<string> = []

const files = {
	pickImage: (
		accept: ReadonlyArray<string>,
		fallback: string,
		maxSide: number,
		offerFiles: boolean,
		done: Done,
	) => {
		log.push(`pick ${accept.join(",")} ${fallback} ${maxSide} ${offerFiles}`)
		if (holdPick) heldPick = done
		else done(next, pickError)
	},
	cropSquare: (handle: string, x: number, y: number, size: number, side: number, done: Done) => {
		log.push(`crop ${handle} ${x} ${y} ${size} ${side}`)
		done(image("cropped", "image/jpeg"), null)
	},
	upload: (
		handle: string,
		url: string,
		type: string,
		done: (status: number, error: string | null) => void,
	) => {
		log.push(`put ${handle} ${url} ${type}`)
		done(putStatus, null)
		return 1
	},
	cancel: () => {},
	release: (handle: string) => log.push(`release ${handle}`),
}

/** The presign requests' bodies, and the API's answer to the next one. */
const presigned: Array<unknown> = []
let presignAnswer: () => Response = () =>
	Response.json({ uploadUrl: "https://bucket/put", key: "k/1", publicUrl: "" })

/** The real API client over a fake transport: the presign is encoded and decoded as in the app. */
const http = Layer.succeed(
	HttpClient.HttpClient,
	HttpClient.make((request) =>
		Effect.sync(() => {
			const body = request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : ""
			presigned.push({ method: request.method, url: request.url, body: JSON.parse(body) as unknown })
			return HttpClientResponse.fromWeb(request, presignAnswer())
		}),
	),
)
const api = HazelApiClientLayer.pipe(
	Layer.provide(
		Layer.mergeAll(
			http,
			Layer.succeed(ClientDataConfig, { apiUrl: "https://api.test", isRetryableError: () => false }),
			Layer.succeed(Session, {
				getAccessToken: () => Promise.reject(new Error("the uploads ask for no sync token")),
				invalidateAccessToken: () => {},
				authorization: Effect.succeed("Bearer session"),
			}),
		),
	),
)

const services = Layer.mergeAll(imageUploadsLayer, avatarCropperLayer, emojiFilesLayer).pipe(
	Layer.provide(api),
)
const run = <A, E>(effect: Effect.Effect<A, E, ImageUploads | AvatarCropper | EmojiFiles>) =>
	Effect.runPromiseExit(Effect.provide(effect, services))

const ORG = OrganizationId.make("00000000-0000-4000-8000-000000000001")
const global = globalThis as { __native?: unknown }

beforeEach(() => {
	next = null
	pickError = null
	holdPick = false
	heldPick = null
	putStatus = 200
	presignAnswer = () => Response.json({ uploadUrl: "https://bucket/put", key: "k/1", publicUrl: "" })
	log.length = 0
	presigned.length = 0
	global.__native = { files, shell: { server: { cdn: "https://cdn.test" } } }
})
afterEach(() => {
	delete global.__native
})

describe("photos", () => {
	it("picks, crops to 512 and uploads an avatar", async () => {
		next = image("photo", "image/jpeg")
		const exit = await run(
			Effect.gen(function* () {
				const uploads = yield* ImageUploads
				const cropper = yield* AvatarCropper
				const picked = yield* uploads.pick("avatar")
				if (picked === null) return null
				const source = yield* cropper.open(picked)
				const cropped = yield* cropper.crop(picked, source, { x: 100, y: 0, size: 600 })
				return { source, url: yield* uploads.upload({ _tag: "UserAvatar" }, cropped) }
			}),
		)
		expect(exit).toEqual(
			Exit.succeed({
				source: { src: "file:///tmp/photo", width: 800, height: 600 },
				url: "https://cdn.test/k/1",
			}),
		)
		expect(log).toEqual([
			"pick image/jpeg,image/png,image/webp image/jpeg 2048 false",
			"crop photo 100 0 600 512",
			"release photo",
			"put cropped https://bucket/put image/jpeg",
			"release cropped",
		])
		expect(presigned).toEqual([
			{
				method: "POST",
				url: "https://api.test/uploads/presign",
				body: { type: "user-avatar", contentType: "image/jpeg", fileSize: 1000 },
			},
		])
	})

	it("a cancelled pick picks nothing", async () => {
		const exit = await run(
			Effect.flatMap(Effect.service(ImageUploads), (uploads) => uploads.pick("avatar")),
		)
		expect(exit).toEqual(Exit.succeed(null))
	})

	it("an unreadable photo picks nothing", async () => {
		pickError = "unreadable"
		const exit = await run(
			Effect.flatMap(Effect.service(ImageUploads), (uploads) => uploads.pick("avatar")),
		)
		expect(exit).toEqual(Exit.succeed(null))
	})

	it("lets go of a photo picked after the page stopped waiting for it", async () => {
		holdPick = true
		const exit = await run(
			Effect.gen(function* () {
				const uploads = yield* ImageUploads
				const fiber = yield* Effect.forkChild(uploads.pick("avatar"))
				yield* Effect.yieldNow
				yield* Fiber.interrupt(fiber)
				// The picker answers after the page has gone.
				heldPick?.(image("late", "image/png"), null)
			}),
		)
		expect(Exit.isSuccess(exit)).toBe(true)
		expect(log.at(-1)).toBe("release late")
	})

	it("a new pick lets go of an abandoned one", async () => {
		await run(
			Effect.gen(function* () {
				const uploads = yield* ImageUploads
				next = image("first", "image/png")
				yield* uploads.pick("avatar")
				next = image("second", "image/png")
				yield* uploads.pick("avatar")
			}),
		)
		expect(log).toContain("release first")
		expect(log).not.toContain("release second")
	})

	it("a failed PUT is a storage failure", async () => {
		next = image("logo", "image/png")
		putStatus = 500
		const exit = await run(
			Effect.gen(function* () {
				const uploads = yield* ImageUploads
				const picked = yield* uploads.pick("avatar")
				if (picked === null) return null
				return yield* uploads.upload({ _tag: "OrganizationAvatar", organizationId: ORG }, picked)
			}).pipe(Effect.mapError((error) => error.failure)),
		)
		expect(exit).toEqual(Exit.fail("StorageError"))
		expect(log.at(-1)).toBe("release logo")
	})

	it("a presign the API refuses is rejected, and nothing is PUT", async () => {
		next = image("logo", "image/png")
		presignAnswer = () => Response.json({ _tag: "UploadError", message: "no bucket" }, { status: 500 })
		const exit = await run(
			Effect.gen(function* () {
				const uploads = yield* ImageUploads
				const picked = yield* uploads.pick("avatar")
				if (picked === null) return null
				return yield* uploads.upload({ _tag: "OrganizationAvatar", organizationId: ORG }, picked)
			}).pipe(Effect.mapError((error) => error.failure)),
		)
		expect(exit).toEqual(Exit.fail("PresignRejected"))
		expect(log.some((line) => line.startsWith("put"))).toBe(false)
		expect(log.at(-1)).toBe("release logo")
	})

	it("holds an emoji under its file URL and uploads it", async () => {
		next = image("party", "image/gif")
		const exit = await run(
			Effect.gen(function* () {
				const emojis = yield* EmojiFiles
				const held = yield* emojis.pick
				if (held === null) return null
				const url = yield* emojis.upload(held.previewUrl, ORG)
				yield* emojis.release(held.previewUrl)
				return { held, url }
			}),
		)
		expect(exit).toEqual(
			Exit.succeed({
				held: { previewUrl: "file:///tmp/party", fileName: "party.gif" },
				url: "https://cdn.test/k/1",
			}),
		)
		expect(log[0]).toBe("pick image/png,image/gif,image/webp image/png 256 true")
		expect(log.at(-1)).toBe("release party")
	})

	it("refuses an emoji over 256KB and lets it go", async () => {
		next = image("big", "image/png", 300 * 1024)
		const exit = await run(
			Effect.flatMap(Effect.service(EmojiFiles), (emojis) => emojis.pick).pipe(
				Effect.mapError((error) => error.reason),
			),
		)
		expect(exit).toEqual(Exit.fail("TooLarge"))
		expect(log.at(-1)).toBe("release big")
	})

	it("an unreadable emoji file is an invalid type", async () => {
		pickError = "unreadable"
		const exit = await run(
			Effect.flatMap(Effect.service(EmojiFiles), (emojis) => emojis.pick).pipe(
				Effect.mapError((error) => error.reason),
			),
		)
		expect(exit).toEqual(Exit.fail("InvalidType"))
	})
})
