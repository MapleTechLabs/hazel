/**
 * The desktop app's incoming call window: a small window of its own, over every other app, that
 * the Tauri host opens and closes (`apps/desktop/src-tauri/src/call_popup.rs`) and that shows
 * `public/call-popup.html`. Its Accept and Decline come back to this page as a
 * `call-popup:action` event; the host brings the main window to the front on Accept.
 */
import { Effect, Queue, Schema, Stream } from "effect"
import { isDesktop } from "./desktop"
import { getTauriCore, getTauriEvent } from "./tauri"

export const CallPopupAction = Schema.Literals(["accept", "decline", "ready", "fallback"])
export type CallPopupAction = typeof CallPopupAction.Type

/** What the window shows. */
export interface CallPopupContent {
	readonly caller: string
	/** Under the caller: "Incoming call", or where for a group DM. */
	readonly subtitle: string
	readonly avatarUrl: string | null
}

/**
 * The theme tokens the window draws with, read off this page as they resolve now: the user's preset
 * (brand, gray palette) and light or dark, so the window looks like the app it belongs to.
 */
const PALETTE_TOKENS = [
	"overlay",
	"overlay-fg",
	"muted-fg",
	"border",
	"primary",
	"primary-fg",
	"danger",
	"danger-fg",
	"secondary",
] as const

const appTheme = (): { readonly palette: Record<string, string>; readonly dark: boolean } => {
	if (typeof document === "undefined") return { palette: {}, dark: false }
	const root = document.documentElement
	const style = getComputedStyle(root)
	const palette: Record<string, string> = {}
	for (const token of PALETTE_TOKENS) {
		const value = style.getPropertyValue(`--${token}`).trim()
		if (value !== "") palette[token] = value
	}
	return { palette, dark: root.classList.contains("dark") }
}

/** Whether this page can open the call window: the desktop app, with its host's commands. */
export const canShowCallPopup = (): boolean =>
	isDesktop && getTauriCore() !== undefined && getTauriEvent() !== undefined

const decodeEvent = Schema.decodeUnknownOption(
	Schema.Struct({
		token: Schema.String,
		action: CallPopupAction,
	}),
)

/** One subscription owns one window. The card stays available until its first visible frame. */
export const callPopupActions = (content: CallPopupContent): Stream.Stream<CallPopupAction> =>
	Stream.callback<CallPopupAction>((queue) =>
		Effect.gen(function* () {
			const core = getTauriCore()
			const event = getTauriEvent()
			if (!canShowCallPopup() || !core || !event) return
			const token = crypto.randomUUID()
			let disposed = false
			let ready = false
			let unlisten: (() => void) | undefined
			let opening: Promise<unknown> | undefined
			const close = () => core.invoke("call_popup_close", { token }).catch(() => undefined)
			const cleanup = () => {
				if (disposed) return
				disposed = true
				unlisten?.()
				if (opening) void close()
			}
			const fallback = () => {
				if (disposed) return
				Queue.offerUnsafe(queue, "fallback")
				cleanup()
			}
			const timer = setTimeout(() => {
				if (!ready) fallback()
			}, 3000)
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					clearTimeout(timer)
					cleanup()
				}),
			)
			void (async () => {
				unlisten = await event.listen<unknown>("call-popup:action", ({ payload }) => {
					const decoded = decodeEvent(payload)
					if (disposed || decoded._tag !== "Some" || decoded.value.token !== token) return
					const { action } = decoded.value
					if (action === "fallback") return fallback()
					if (action === "ready") ready = true
					Queue.offerUnsafe(queue, action)
					if (action !== "ready") cleanup()
				})
				if (disposed) return unlisten()
				opening = core.invoke("call_popup_open", { token, ...content, ...appTheme() })
				await opening
				if (disposed) await close()
			})().catch(fallback)
			return yield* Effect.never
		}),
	)
