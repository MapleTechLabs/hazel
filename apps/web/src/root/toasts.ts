// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The app's toasts (sonner's queue, today's `overlay/toaster.ts`): every page, modal, palette and
 * root toast lands here. A toast with the `id` of a shown one replaces it in place and restarts its
 * timer; a loading or sticky one stays until it is replaced or dismissed; an action button closes
 * the toast and reports its key. Drawn as hazel `toast`s (`AppToasts`).
 */
import { Command, Component, UiSchema } from "@effect/ui"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Duration, Effect, Match, Schema } from "effect"
import { playFeedback } from "../platform/feedback"
import { ToastAction, ToastRequest } from "../overlay/toasts"

/** How long a toast stays up (the kit's default). */
export const TOAST_DURATION = Duration.seconds(4)

export const Entry = Schema.Struct({
	id: Schema.Int,
	/** Bumped when the toast is replaced in place: a timer for an older version is stale. */
	version: Schema.Int,
	toast: ToastRequest,
})
export type Entry = typeof Entry.Type

export const Model = Schema.Struct({ entries: Schema.Array(Entry), nextId: Schema.Int })
export type Model = typeof Model.Type

export const init = (): Model => ({ entries: [], nextId: 1 })

const stays = (toast: ToastRequest) => toast.isSticky === true || toast.intent === "loading"

export const Message = UiSchema.TaggedEnum({
	/** The timer of `id` at `version` ran out. */
	ElapsedToast: { id: Schema.Int, version: Schema.Int },
	DismissedToast: { id: Schema.Int },
	PressedToastAction: { id: Schema.Int, action: ToastAction },
})
export type Message = typeof Message.Type

/** Closes the toast `id` once `TOAST_DURATION` has passed, unless it was replaced since. */
export const ExpireToast = Command.make(
	"ExpireToast",
	{ args: { id: Schema.Int, version: Schema.Int } },
	({ id, version }) => Effect.as(Effect.sleep(TOAST_DURATION), Message.ElapsedToast({ id, version })),
)

/** An outcome's toast plays its haptic as it shows (`platform/feedback.ts`). */
const OutcomeKind = Schema.Literals(["success", "warning", "error"])
const isOutcome = Schema.is(OutcomeKind)

export const PlayToastFeedback = Command.make(
	"PlayToastFeedback",
	{ args: { kind: OutcomeKind } },
	({ kind }) => Effect.sync(() => (playFeedback(kind), Component.noop)),
)

export type ToastCommand = ReturnType<typeof ExpireToast.make> | ReturnType<typeof PlayToastFeedback.make>

export interface Next {
	readonly model: Model
	readonly commands: ReadonlyArray<ToastCommand>
	/** An action button's key, for the root to carry out. */
	readonly action?: ToastAction
}

/** `toast.success(title, { id, description })` and friends; a shown `id` is updated in place. */
export const push = (model: Model, toast: ToastRequest): Next => {
	const shown =
		toast.id === undefined ? undefined : model.entries.find((entry) => entry.toast.id === toast.id)
	const entry: Entry =
		shown === undefined
			? { id: model.nextId, version: 0, toast }
			: { id: shown.id, version: shown.version + 1, toast }
	const next: Model = {
		entries:
			shown === undefined
				? [...model.entries, entry]
				: model.entries.map((current) => (current.id === entry.id ? entry : current)),
		nextId: shown === undefined ? model.nextId + 1 : model.nextId,
	}
	return {
		model: next,
		commands: [
			...(stays(toast) ? [] : [ExpireToast.make({ id: entry.id, version: entry.version })]),
			...(isOutcome(toast.intent) ? [PlayToastFeedback.make({ kind: toast.intent })] : []),
		],
	}
}

const without = (model: Model, id: number): Model => ({
	...model,
	entries: model.entries.filter((entry) => entry.id !== id),
})

export const update = (model: Model, message: Message): Next =>
	Message.match(message, {
		ElapsedToast: ({ id, version }): Next => ({
			model: model.entries.some((entry) => entry.id === id && entry.version === version)
				? without(model, id)
				: model,
			commands: [],
		}),
		DismissedToast: ({ id }): Next => ({ model: without(model, id), commands: [] }),
		PressedToastAction: ({ id, action }): Next => ({ model: without(model, id), commands: [], action }),
	})

// VIEW

const toneOf = (intent: ToastRequest["intent"]) =>
	Match.value(intent).pipe(
		Match.when("success", () => "success" as const),
		Match.when("error", () => "danger" as const),
		Match.when("warning", () => "warning" as const),
		Match.orElse(() => "neutral" as const),
	)

/** The shown toasts, newest last; each one's close and action button report back. */
export const AppToasts = Hazel.component({
	name: "AppToasts",
	props: Schema.Struct({ entries: Schema.Array(Entry) }),
	model: Schema.Struct({}),
	message: Message,
	events: Message,
}).make({
	init: () => ({}),
	update: {
		ElapsedToast: ($, message) => $.emit(message),
		DismissedToast: ($, message) => $.emit(message),
		PressedToastAction: ($, message) => $.emit(message),
	},
	// The toasts sit in the top layer: the stack around them takes no room.
	view: (h) =>
		h.stack.children(
			...h.props.entries.map(({ id, toast }) => {
				const base = h.toast
					.key(`toast:${id}`)
					.open(true)
					.tone(toneOf(toast.intent))
					.title(toast.title)
					.description(toast.description ?? undefined)
					.loading(toast.intent === "loading")
					.on("dismiss", Message.DismissedToast({ id }))
				return toast.action === undefined
					? base
					: base.action(
							h.button
								.label(toast.action.label)
								.size("small")
								.on("press", Message.PressedToastAction({ id, action: toast.action.key })),
						)
			}),
		),
})
