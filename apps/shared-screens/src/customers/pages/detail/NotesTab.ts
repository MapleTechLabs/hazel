// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The customer page's Notes tab (today's `page/customers/detail/notes-tab.ts`): a markdown composer,
 * then the pinned notes and the rest, newest first; the author edits and deletes their own, anyone
 * pins. A failed save puts its text back where it was typed, if nothing was typed there since.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { CustomerAccountId, CustomerNoteId, OrganizationId, UserId } from "@hazel/schema"
import { Hazel, TextField } from "@hazel/ui/vocabulary/index"
import { Cause, Effect, Layer, Option, Predicate, Schema } from "effect"
import { withData } from "../../../app/live"
import { ShowToast } from "../../../app/requests"
import { causeCopy, errorToast } from "../../../modals/feedback"
import { makeCustomerActions } from "../../data/actions"
import { formatDate, formatRelative } from "../../data/format"
import { makeCustomerQueries, SignalRow } from "../../data/queries"
import { personAvatar } from "../../ui/identity"
import { memberOf, noteBlocks, NoteRow, notesStream, sortedNotes, TabProps } from "./shared"

// MODEL

export const NoteAction = Schema.Literals(["create", "update", "delete"])
export type NoteAction = typeof NoteAction.Type

export const NotesModel = Schema.Struct({
	notes: Schema.NullOr(Schema.Array(NoteRow)),
	signals: Schema.Array(SignalRow),
	composer: TextField.State,
	pinned: Schema.Boolean,
	editing: Schema.NullOr(Schema.Struct({ noteId: CustomerNoteId, field: TextField.State })),
	/** The note the delete confirmation asks about. */
	deleting: Schema.NullOr(CustomerNoteId),
})
export type NotesModel = typeof NotesModel.Type

export const NotesMessage = UiSchema.TaggedEnum({
	UpdatedNotes: { notes: Schema.Array(NoteRow) },
	UpdatedSignals: { signals: Schema.Array(SignalRow) },
	ChangedComposer: { payload: TextField.ChangePayload },
	ToggledPin: { checked: Schema.Boolean },
	PressedSave: {},
	PressedEdit: { noteId: CustomerNoteId },
	ChangedEdit: { payload: TextField.ChangePayload },
	PressedCancelEdit: {},
	PressedSaveEdit: {},
	PressedPin: { noteId: CustomerNoteId, pinned: Schema.Boolean },
	PressedDelete: { noteId: CustomerNoteId },
	DismissedDelete: {},
	PressedConfirmDelete: {},
	/** `noteId` null: the composer's text; else an edit's. */
	FailedNoteAction: {
		action: NoteAction,
		title: Schema.String,
		description: Schema.NullOr(Schema.String),
		draft: Schema.NullOr(Schema.Struct({ noteId: Schema.NullOr(CustomerNoteId), body: Schema.String })),
	},
})
export type NotesMessage = typeof NotesMessage.Type
const M = NotesMessage

// COMMANDS

const Silent = Schema.Union([NotesMessage, Component.Noop])

const VERB = { create: "save", update: "update", delete: "delete" } as const satisfies Record<
	NoteAction,
	string
>

const isNotFound = (cause: Cause.Cause<unknown>) => {
	const error = Option.getOrUndefined(Cause.findErrorOption(cause))
	return Predicate.hasProperty(error, "_tag") && error._tag === "CustomersNotFoundError"
}

/** A note write's failure: its copy, and the text a failed save or edit hands back. */
const settled =
	(action: NoteAction, draft: { readonly noteId: CustomerNoteId | null; readonly body: string } | null) =>
	<A, E>(effect: Effect.Effect<A, E>): Effect.Effect<NotesMessage | Component.Noop> =>
		effect.pipe(
			Effect.as<NotesMessage | Component.Noop>(Component.noop),
			Effect.tapCause((cause) => Effect.logWarning(`note ${action} failed`, cause)),
			// BOUNDARY: every failure reads as "It was deleted." or the shared copy.
			Effect.catchCause((cause) => {
				const copy = causeCopy(cause, {
					CustomersNotFoundError: {
						title: `Couldn't ${VERB[action]} the note`,
						description: "It was deleted.",
					},
				})
				return Effect.succeed(
					M.FailedNoteAction({
						action,
						title: copy.title,
						description: copy.description ?? null,
						// An edit of a deleted note has nowhere to go back to.
						draft: action === "update" && isNotFound(cause) ? null : draft,
					}),
				)
			}),
		)

/** Add, edit (the author) or pin (anyone), or delete a note; optimistic. */
export class WriteNote extends Command.Service<WriteNote>()("hazel/customers/detail/WriteNote", {
	args: {
		organizationId: OrganizationId,
		write: Schema.Union([
			Schema.TaggedStruct("Create", {
				accountId: CustomerAccountId,
				authorUserId: UserId,
				body: Schema.String,
				pinned: Schema.Boolean,
			}),
			Schema.TaggedStruct("Update", {
				noteId: CustomerNoteId,
				body: Schema.optionalKey(Schema.String),
				pinned: Schema.optionalKey(Schema.Boolean),
			}),
			Schema.TaggedStruct("Delete", { noteId: CustomerNoteId }),
		]),
	},
	success: Silent,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			const { createNoteAction, deleteNoteAction, updateNoteAction } = makeCustomerActions(data)
			return ({ organizationId, write }) => {
				const provide = Effect.provideService(HazelRpc, rpc)
				if (write._tag === "Create")
					return createNoteAction({
						organizationId,
						accountId: write.accountId,
						authorUserId: write.authorUserId,
						body: write.body,
						pinned: write.pinned,
					}).pipe(provide, settled("create", { noteId: null, body: write.body }))
				if (write._tag === "Delete")
					return deleteNoteAction({ organizationId, noteId: write.noteId }).pipe(
						provide,
						settled("delete", null),
					)
				const { _tag, ...edit } = write
				return updateNoteAction({ organizationId, ...edit }).pipe(
					provide,
					settled(
						"update",
						edit.body === undefined ? null : { noteId: edit.noteId, body: edit.body },
					),
				)
			}
		}),
	)
}

// COMPONENT

const NotesTabDef = Hazel.component({
	name: "CustomerNotesTab",
	props: TabProps,
	model: NotesModel,
	message: NotesMessage,
})

type H = Parameters<Parameters<typeof NotesTabDef.make>[0]["view"]>[0]

// HAZEL-GAP(pk6-composer-card): today's composer is one card, the textarea borderless over a footer row; here a field over the row.
const composer = (h: H, model: NotesModel) =>
	h.frame.key("composer").children(
		h.textArea
			.label("New note")
			.placeholder("Write a note… Markdown works: **bold**, lists, `code`.")
			.value(model.composer)
			.on("change", (payload) => M.ChangedComposer({ payload })),
		h.stack
			.axis("horizontal")
			.align("center")
			.density("cozy")
			.wrap()
			.children(
				// A row keeps the checkbox at its own width (a toggle fills its line alone).
				h.stack.axis("horizontal").children(
					h.toggle
						.style("checkbox")
						.label("Pin to top")
						.checked(model.pinned)
						.on("change", ({ checked }) => M.ToggledPin({ checked })),
				),
				h.props.isMobile
					? null
					: h.text
							.role("caption")
							.tone("muted")
							.children(
								`Visible to everyone in ${h.props.organizationName}. Never sent to the customer.`,
							),
				h.spacer,
				h.button
					.label("Save note")
					.size("small")
					.disabled(model.composer.text.trim() === "")
					.on("press", M.PressedSave()),
			),
	)

const noteCard = (h: H, model: NotesModel, note: NoteRow) => {
	const { props } = h
	const author = memberOf(props, note.authorUserId)
	const now = new Date(props.nowMs)
	const isMine = note.authorUserId === props.userId
	const signal =
		note.signalId === null ? undefined : model.signals.find((entry) => entry.id === note.signalId)
	const editing = model.editing?.noteId === note.id ? model.editing : null
	return h.frame.key(note.id).children(
		h.stack
			.axis("horizontal")
			.align("center")
			.density("compact")
			.children(
				personAvatar(h, author),
				h.text
					.role("label")
					.strong()
					.truncate()
					.children(author?.name ?? "Someone"),
				h.text
					.role("caption")
					.tone("muted")
					.children(
						[
							formatDate(new Date(note.createdAtMs), { now, withYear: true }),
							note.editedAtMs === null
								? null
								: `edited ${formatRelative(new Date(note.editedAtMs), now)}`,
						]
							.filter((part) => part !== null)
							.join(" · "),
					),
				signal === undefined
					? null
					: h.badge.style("outline").truncate().label(`On signal: ${signal.title}`),
				h.spacer,
				h.button
					.key("pin")
					.label(note.pinned ? "Unpin" : "Pin to top")
					.icon(note.pinned ? "unpin" : "pin")
					.iconOnly()
					.selected(note.pinned)
					.variant("ghost")
					.size("xsmall")
					.on("press", M.PressedPin({ noteId: note.id, pinned: !note.pinned })),
				isMine && editing === null
					? h.button
							.key("edit")
							.label("Edit")
							.icon("edit")
							.iconOnly()
							.variant("ghost")
							.size("xsmall")
							.on("press", M.PressedEdit({ noteId: note.id }))
					: null,
				isMine
					? h.button
							.key("delete")
							.label("Delete")
							.icon("trash")
							.iconOnly()
							.variant("ghost")
							.size("xsmall")
							.on("press", M.PressedDelete({ noteId: note.id }))
					: null,
			),
		editing === null
			? h.richText.key("body").blocks(noteBlocks(note.body))
			: h.stack
					.key("edit")
					.density("compact")
					.children(
						h.textArea
							.label("Edit note")
							.value(editing.field)
							.on("change", (payload) => M.ChangedEdit({ payload })),
						h.stack
							.axis("horizontal")
							.density("compact")
							.children(
								h.spacer,
								h.button
									.label("Cancel")
									.variant("ghost")
									.size("small")
									.on("press", M.PressedCancelEdit()),
								h.button
									.label("Save")
									.size("small")
									.disabled(editing.field.text.trim() === "")
									.on("press", M.PressedSaveEdit()),
							),
					),
	)
}

const group = (h: H, key: string, title: string, cards: ReadonlyArray<ReturnType<typeof noteCard>>) =>
	cards.length === 0
		? null
		: h.stack
				.key(key)
				.density("compact")
				.children(h.text.role("label").strong().children(title), ...cards)

const deleteDialog = (h: H) =>
	h.dialog
		.key("delete-note")
		.open(true)
		.destructive()
		.title("Delete this note?")
		.description("It's removed for everyone. This can't be undone.")
		.on("dismiss", M.DismissedDelete())
		.actions(
			h.button.label("Cancel").variant("outline").on("press", M.DismissedDelete()),
			h.button.label("Delete note").variant("danger").on("press", M.PressedConfirmDelete()),
		)

// UPDATE

const patchNote = (
	notes: NotesModel["notes"],
	noteId: CustomerNoteId,
	patch: (note: NoteRow) => NoteRow | null,
): NotesModel["notes"] =>
	notes?.flatMap((note) => {
		if (note.id !== noteId) return [note]
		const next = patch(note)
		return next === null ? [] : [next]
	}) ?? null

export const NotesTabNoDeps = NotesTabDef.make({
	init: () => ({
		notes: null,
		signals: [],
		composer: TextField.empty,
		pinned: false,
		editing: null,
		deleting: null,
	}),
	update: {
		UpdatedNotes: ($, { notes }) => $.evolve({ notes: () => notes }),
		UpdatedSignals: ($, { signals }) => $.evolve({ signals: () => signals }),
		ChangedComposer: ($, { payload }) =>
			$.evolve({ composer: (field) => TextField.changed(field, payload) }),
		ToggledPin: ($, { checked }) => $.evolve({ pinned: checked }),
		PressedSave: ($) => {
			const body = $.model.composer.text.trim()
			const authorUserId = $.props.userId
			if (authorUserId === null || body === "") return $.model
			return $.evolve({ composer: TextField.empty, pinned: false }).run(
				WriteNote.make({
					organizationId: $.props.organizationId,
					write: {
						_tag: "Create",
						accountId: $.props.account.id,
						authorUserId,
						body,
						pinned: $.model.pinned,
					},
				}),
			)
		},
		PressedEdit: ($, { noteId }) => {
			const note = $.model.notes?.find((entry) => entry.id === noteId)
			return note === undefined
				? $.model
				: $.evolve({ editing: { noteId, field: TextField.set(TextField.empty, note.body) } })
		},
		ChangedEdit: ($, { payload }) =>
			$.evolve({
				editing: (editing) =>
					editing === null
						? null
						: { ...editing, field: TextField.changed(editing.field, payload) },
			}),
		PressedCancelEdit: ($) => $.evolve({ editing: null }),
		PressedSaveEdit: ($) => {
			const editing = $.model.editing
			const body = editing?.field.text.trim() ?? ""
			if (editing === null || body === "") return $.model
			return $.evolve({
				editing: null,
				notes: (notes) =>
					patchNote(notes, editing.noteId, (note) => ({
						...note,
						body,
						editedAtMs: $.props.nowMs,
					})),
			}).run(
				WriteNote.make({
					organizationId: $.props.organizationId,
					write: { _tag: "Update", noteId: editing.noteId, body },
				}),
			)
		},
		PressedPin: ($, { noteId, pinned }) =>
			$.evolve({ notes: (notes) => patchNote(notes, noteId, (note) => ({ ...note, pinned })) }).run(
				WriteNote.make({
					organizationId: $.props.organizationId,
					write: { _tag: "Update", noteId, pinned },
				}),
			),
		PressedDelete: ($, { noteId }) => $.evolve({ deleting: noteId }),
		DismissedDelete: ($) => $.evolve({ deleting: null }),
		PressedConfirmDelete: ($) => {
			const noteId = $.model.deleting
			if (noteId === null) return $.model
			return $.evolve({ deleting: null, notes: (notes) => patchNote(notes, noteId, () => null) }).run(
				WriteNote.make({ organizationId: $.props.organizationId, write: { _tag: "Delete", noteId } }),
			)
		},
		FailedNoteAction: ($, { title, description, draft }) => {
			const toast = ShowToast.make({
				toast: errorToast({ title, description: description ?? undefined }),
			})
			if (draft === null) return $.run(toast)
			const { noteId } = draft
			// Back where it was typed, unless something else was typed there since.
			if (noteId === null)
				return $.model.composer.text === ""
					? $.evolve({ composer: TextField.set(TextField.empty, draft.body) }).run(toast)
					: $.run(toast)
			return $.model.editing === null && $.model.notes?.some((note) => note.id === noteId) === true
				? $.evolve({ editing: { noteId, field: TextField.set(TextField.empty, draft.body) } }).run(
						toast,
					)
				: $.run(toast)
		},
	},
	subscriptions: ({ props }) => [
		Subscription.make("notes", [props.organizationId, props.account.id], ([organizationId, accountId]) =>
			withData((data) =>
				notesStream(data)(organizationId, CustomerAccountId.make(accountId), (notes) =>
					M.UpdatedNotes({ notes }),
				),
			),
		),
		// "On signal" names a note's signal.
		Subscription.make("signals", [props.organizationId], ([organizationId]) =>
			withData((data) =>
				makeCustomerQueries(data).signalsStream(organizationId, (signals) =>
					M.UpdatedSignals({ signals }),
				),
			),
		),
	],
	view: (h, model) => {
		const notes = sortedNotes(model.notes ?? [])
		const pinned = notes.filter((note) => note.pinned)
		const others = notes.filter((note) => !note.pinned)
		return h.stack
			.key("notes")
			.density("regular")
			.children(
				composer(h, model),
				h.stack
					.key("title")
					.axis("horizontal")
					.align("center")
					.density("compact")
					.children(
						h.heading.children("Notes"),
						h.text.role("label").tone("muted").numeric().children(String(notes.length)),
						h.spacer,
						h.text.role("caption").tone("muted").children("Pinned, then newest"),
					),
				model.notes === null
					? h.progress.key("loading").style("spinner").label("Loading notes...")
					: notes.length === 0
						? h.frame
								.key("empty")
								.surface("inset")
								.children(h.emptyState.title("No notes yet. Write the first one above."))
						: null,
				group(
					h,
					"pinned",
					"Pinned",
					pinned.map((note) => noteCard(h, model, note)),
				),
				group(
					h,
					"others",
					pinned.length > 0 ? "Other notes" : "All notes",
					others.map((note) => noteCard(h, model, note)),
				),
				model.deleting === null ? null : deleteDialog(h),
			)
	},
})

export const notesTabLayer = WriteNote.layer

/** The tab on the host's data and RPC client. */
export const NotesTab = NotesTabNoDeps.pipe(Component.provide(Layer.mergeAll(notesTabLayer)))
