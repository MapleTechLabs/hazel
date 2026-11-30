/**
 * The UI platform services in a browser: `Files.pick` opens a file input, `Files.dropped` takes
 * the files the web composer held from its last drop or paste (`holdDroppedFiles`), and both upload
 * as channel attachments (`../attachment-upload.ts`, a `fetch` PUT of the `File`). `Clipboard.write`
 * is `navigator.clipboard.writeText`, `Haptics` a short `navigator.vibrate` on touch screens, and
 * `Share` the browser's share sheet or, without one, a copied link.
 */
import { Effect, Layer } from "effect"
import type { HttpClient } from "effect/http"
import type { HazelRpc } from "../../rpc"
import { type HeldFile, type UploadTarget, uploadAll } from "../attachment-upload"
import type { ClientDataConfig, Session } from "../services"
import {
	Clipboard,
	ClipboardError,
	Files,
	FilesError,
	type HapticKind,
	Haptics,
	type PickAccept,
	Share,
	ShareError,
} from "../ui-services"

type FileLike = Pick<File, "name" | "size" | "type">

/** The files of the composer's last `files` event, until `Files.dropped` takes them. */
let dropped: ReadonlyArray<File> = []

/** The web composer keeps a drop's or paste's files here when it sends `files` (lane A2). */
export const holdDroppedFiles = (files: Iterable<File>): void => {
	dropped = [...files]
}

const ACCEPT = { any: "", media: "image/*,video/*" } satisfies Record<PickAccept, string>

/**
 * The browser's picker. A dismissed picker fires `cancel` (and, where it does not, the next focus
 * of the window with no `change` ends the pick empty).
 */
export const pickWithInput = (accept: PickAccept, multiple: boolean): Effect.Effect<ReadonlyArray<File>> =>
	Effect.callback<ReadonlyArray<File>>((resume) => {
		const input = document.createElement("input")
		input.type = "file"
		input.multiple = multiple
		if (ACCEPT[accept] !== "") input.accept = ACCEPT[accept]
		input.style.display = "none"
		let done = false
		const finish = (files: ReadonlyArray<File>) => {
			if (done) return
			done = true
			window.removeEventListener("focus", onFocus)
			input.remove()
			resume(Effect.succeed(files))
		}
		const onFocus = () => setTimeout(() => finish([...(input.files ?? [])]), 500)
		input.addEventListener("change", () => finish([...(input.files ?? [])]))
		input.addEventListener("cancel", () => finish([]))
		window.addEventListener("focus", onFocus)
		document.body.append(input)
		input.click()
		return Effect.sync(() => {
			done = true
			window.removeEventListener("focus", onFocus)
			input.remove()
		})
	})

/** An image's size, when the browser can decode it; nothing for other files. */
const measured = (file: File): Effect.Effect<HeldFile & { readonly file: File }> =>
	Effect.promise(async () => {
		const base = { name: file.name, size: file.size, type: file.type, file }
		if (!file.type.startsWith("image/") || typeof createImageBitmap !== "function") return base
		try {
			const bitmap = await createImageBitmap(file)
			const size = { width: bitmap.width, height: bitmap.height }
			bitmap.close()
			return { ...base, ...size }
		} catch {
			return base
		}
	})

/** The presigned PUT of a `File`. */
export const putFile =
	(file: FileLike & Blob) =>
	(uploadUrl: string, contentType: string): Effect.Effect<void, FilesError> =>
		Effect.tryPromise({
			try: (signal) =>
				fetch(uploadUrl, {
					method: "PUT",
					body: file,
					headers: { "content-type": contentType },
					signal,
				}),
			catch: () => new FilesError({ reason: "uploadFailed" }),
		}).pipe(
			Effect.flatMap((response) =>
				response.ok ? Effect.void : Effect.fail(new FilesError({ reason: "uploadFailed" })),
			),
		)

export interface FilesWebOptions {
	/** The channel the files go to; `undefined` fails the pick (no composer is open). */
	readonly target: () => UploadTarget | undefined
	/** The picker; a test passes its own. */
	readonly pick?: (accept: PickAccept, multiple: boolean) => Effect.Effect<ReadonlyArray<File>>
}

/** `Files` in a browser. Needs the data layer's RPC, HTTP client, session and config. */
export const FilesWeb = (options: FilesWebOptions) =>
	Layer.effect(
		Files,
		Effect.gen(function* () {
			const context = yield* Effect.context<
				HazelRpc | HttpClient.HttpClient | Session | ClientDataConfig
			>()
			const pick = options.pick ?? pickWithInput
			const upload = (files: ReadonlyArray<File>) =>
				Effect.gen(function* () {
					if (files.length === 0) return []
					const target = options.target()
					if (target === undefined) return yield* new FilesError({ reason: "uploadFailed" })
					const held = yield* Effect.forEach(files, measured)
					return yield* uploadAll(held, target, (file) => putFile(file.file))
				}).pipe(Effect.provideContext(context))
			return Files.of({
				pick: ({ accept, multiple }) => Effect.flatMap(pick(accept, multiple), upload),
				dropped: Effect.suspend(() => {
					const files = dropped
					dropped = []
					return upload(files)
				}),
			})
		}),
	)

/** `navigator.clipboard`: refused without permission or focus (`denied`), absent off a secure origin. */
export const ClipboardWeb = Layer.succeed(
	Clipboard,
	Clipboard.of({
		write: (text) =>
			Effect.suspend(() => {
				const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard
				if (clipboard?.writeText === undefined)
					return Effect.fail(new ClipboardError({ reason: "unavailable" }))
				return Effect.tryPromise({
					try: () => clipboard.writeText(text),
					catch: () => new ClipboardError({ reason: "denied" }),
				})
			}),
	}),
)

/** Short buzzes, in milliseconds (on, off, on...): a tick for a selection, a double for success. */
const VIBRATIONS = {
	selection: 8,
	impact: 15,
	success: [10, 50, 10],
	warning: [20, 80, 20],
	error: [30, 50, 30, 50, 30],
} satisfies Record<HapticKind, number | ReadonlyArray<number>>

/** A touch screen that can vibrate: a desktop (the Tauri app too) and iOS Safari have no `vibrate`. */
const vibrator = (): ((pattern: number | Array<number>) => boolean) | undefined => {
	if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return undefined
	const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches
	return coarse ? (pattern) => navigator.vibrate(pattern) : undefined
}

/** `navigator.vibrate` on a touch screen that has it; nothing anywhere else. */
export const HapticsWeb = Layer.succeed(
	Haptics,
	Haptics.of({
		play: (kind) =>
			Effect.sync(() => {
				const vibrate = vibrator()
				if (vibrate === undefined) return
				const pattern = VIBRATIONS[kind]
				try {
					vibrate(typeof pattern === "number" ? pattern : [...pattern])
				} catch {
					// A vibration the browser refuses (no user gesture yet) is simply not felt.
				}
			}),
	}),
)

type SharedOutcome = Effect.Success<ReturnType<Share["Service"]["share"]>>

/** What the share sheet answered: shared, dismissed, or unusable here (copy the link instead). */
const shareSheet = (data: ShareData): Effect.Effect<"shared" | "cancelled" | "unavailable"> =>
	Effect.promise(() =>
		navigator.share(data).then(
			() => "shared" as const,
			(error: unknown) =>
				error instanceof Error && error.name === "AbortError"
					? ("cancelled" as const)
					: ("unavailable" as const),
		),
	)

/**
 * `navigator.share` where the browser has it (a dismissed sheet is `cancelled`); otherwise, or when
 * the browser refuses the share, the link goes to the clipboard (`copied`). Neither is `ShareError`.
 */
export const ShareWeb = Layer.effect(
	Share,
	Effect.gen(function* () {
		const clipboard = yield* Clipboard
		const copy = (url: string): Effect.Effect<SharedOutcome, ShareError> =>
			clipboard.write(url).pipe(
				Effect.as({ outcome: "copied" as const }),
				Effect.catchTag("ClipboardError", () =>
					Effect.fail(new ShareError({ reason: "unavailable" })),
				),
			)
		return Share.of({
			share: ({ url, title }) =>
				Effect.suspend((): Effect.Effect<SharedOutcome, ShareError> => {
					const data: ShareData = title === undefined ? { url } : { url, title }
					const canShare =
						typeof navigator !== "undefined" &&
						typeof navigator.share === "function" &&
						(typeof navigator.canShare !== "function" || navigator.canShare(data))
					if (!canShare) return copy(url)
					return Effect.flatMap(shareSheet(data), (outcome) =>
						outcome === "unavailable" ? copy(url) : Effect.succeed({ outcome }),
					)
				}),
		})
	}),
).pipe(Layer.provide(ClipboardWeb))

/** The UI platform services a page may ask for that need nothing from the app: `Files` takes a target. */
export const UiServicesWeb = Layer.mergeAll(ClipboardWeb, HapticsWeb, ShareWeb)
