/**
 * The desktop app's incoming call window: a small window of its own, over every other app, that
 * the Tauri host opens and closes (`apps/desktop/src-tauri/src/call_popup.rs`) and that shows
 * `public/call-popup.html`. Its Accept and Decline come back to this page as a
 * `call-popup:action` event; the host brings the main window to the front on Accept.
 */
import { Effect, Queue, Schema, Stream } from "effect"
import { isDesktop } from "./desktop"
import { getTauriCore, getTauriEvent } from "./tauri"

export const CallPopupAction = Schema.Literals(["accept", "decline"])
export type CallPopupAction = typeof CallPopupAction.Type

/** What the window shows. */
export interface CallPopupContent {
	readonly caller: string
	/** Under the caller: "Incoming call", or where for a group DM. */
	readonly subtitle: string
	readonly avatarUrl: string | null
}

/** Whether this page can open the call window: the desktop app, with its host's commands. */
export const canShowCallPopup = (): boolean =>
	isDesktop && getTauriCore() !== undefined && getTauriEvent() !== undefined

/** The host refused to open the window or to listen for its buttons. */
class CallPopupError extends Schema.TaggedError<CallPopupError, { readonly brand: unique symbol }>()(
	"CallPopupError",
	{ step: Schema.String, cause: Schema.Defect() },
) {}

const decodeAction = Schema.decodeUnknownOption(CallPopupAction)

/**
 * While this runs, the call window shows `content`; it emits each button pressed there, and the
 * window closes when the stream ends (answered, declined, or the call stopped ringing). Empty, and
 * opens nothing, outside the desktop app.
 */
export const callPopupActions = (content: CallPopupContent): Stream.Stream<CallPopupAction> =>
	Stream.callback<CallPopupAction>((queue) =>
		Effect.suspend(() => {
			const core = getTauriCore()
			const event = getTauriEvent()
			if (!canShowCallPopup() || core === undefined || event === undefined) return Effect.void
			return Effect.acquireRelease(
				Effect.tryPromise({
					try: () =>
						event.listen<unknown>("call-popup:action", ({ payload }) => {
							const action = decodeAction(payload)
							if (action._tag === "Some") Queue.offerUnsafe(queue, action.value)
						}),
					catch: (cause) => new CallPopupError({ step: "listen", cause }),
				}),
				(unlisten) => Effect.sync(unlisten),
			).pipe(
				Effect.andThen(
					Effect.acquireRelease(
						Effect.tryPromise({
							try: () =>
								core.invoke("call_popup_open", {
									caller: content.caller,
									subtitle: content.subtitle,
									avatarUrl: content.avatarUrl,
								}),
							catch: (cause) => new CallPopupError({ step: "open", cause }),
						}),
						() => Effect.promise(() => core.invoke("call_popup_close").catch(() => undefined)),
					),
				),
				Effect.catchTag("CallPopupError", (error) =>
					Effect.logWarning("[call-popup] unavailable", error.step, error.cause),
				),
			)
		}).pipe(Effect.andThen(Effect.never)),
	)
