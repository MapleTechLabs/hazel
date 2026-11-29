// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The invite step: up to ten addresses,
 * invited to the workspace as members. It is optional: with no address Continue reads "Skip for
 * now" and moves on; with some, every filled field must be an address, and the send's result shows
 * as a toast as the flow moves on.
 */
import { Command, Component, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import { OrganizationId } from "@hazel/schema"
import { Hazel, TextField } from "@hazel/ui/vocabulary/index"
import { Effect, Schema } from "effect"
import { ShowToast } from "../../app/requests"
import { sendInvitations } from "../../modals/invitations"
import { StepFrame } from "../components/StepLayout"
import { filledEmails, hasSendableEmails, isInvalidEmail, MAX_INVITES, sentToast } from "../domain/invites"
import { OnboardingStepEvents, type StepInput } from "./OnboardingStep"

/** One address field; `id` keys the row, so removing one keeps every other in place. */
export const InviteRow = Schema.Struct({
	id: Schema.Finite,
	email: TextField.State,
	/** Marked by a refused send, cleared by the next edit. */
	invalid: Schema.Boolean,
})
export type InviteRow = typeof InviteRow.Type

export const InviteFormProps = Schema.Struct({ organizationId: Schema.NullOr(OrganizationId) })
export type InviteFormProps = typeof InviteFormProps.Type

export const InviteFormModel = Schema.Struct({
	rows: Schema.Array(InviteRow),
	nextRowId: Schema.Finite,
	isSending: Schema.Boolean,
})
export type InviteFormModel = typeof InviteFormModel.Type

export const InviteFormMessage = UiSchema.TaggedEnum({
	ChangedEmail: { rowId: Schema.Finite, payload: TextField.ChangePayload },
	PressedAdd: {},
	PressedRemove: { rowId: Schema.Finite },
	PressedContinue: {},
	PressedBack: {},
	SucceededSendInvites: { sent: Schema.Finite, failed: Schema.Finite },
	/** Every invitation failed (`sendInvitations` reports per-address failures as counts). */
	FailedSendInvites: {},
})
export type InviteFormMessage = typeof InviteFormMessage.Type

/** Invites each address to the organization as a member. */
export class SendInvites extends Command.Service<SendInvites>()("hazel/onboarding/SendInvites", {
	args: { organizationId: OrganizationId, emails: Schema.Array(Schema.String) },
	success: InviteFormMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(rpc) =>
				({ organizationId, emails }) =>
					sendInvitations(
						organizationId,
						emails.map((email) => ({ email, role: "member" as const })),
					).pipe(
						Effect.provideService(HazelRpc, rpc),
						Effect.map(({ errorCount }) =>
							errorCount === emails.length
								? InviteFormMessage.FailedSendInvites()
								: InviteFormMessage.SucceededSendInvites({
										sent: emails.length,
										failed: errorCount,
									}),
						),
					),
		),
	)
}

const emptyRow = (id: number): InviteRow => ({ id, email: TextField.empty, invalid: false })

const textsOf = (rows: ReadonlyArray<InviteRow>) => rows.map((row) => row.email.text)

const InviteFormDef = Hazel.component({
	name: "InviteForm",
	props: InviteFormProps,
	model: InviteFormModel,
	message: InviteFormMessage,
	events: OnboardingStepEvents,
	// After Back, a send that was in flight is not running any more.
	restore: (model) => ({ ...model, isSending: false }),
})

export const InviteFormNoDeps = InviteFormDef.make({
	init: () => ({ rows: [emptyRow(0)], nextRowId: 1, isSending: false }),
	update: {
		ChangedEmail: ($, { rowId, payload }) =>
			$.evolve({
				rows: (rows) =>
					rows.map((row) =>
						row.id === rowId
							? { id: row.id, email: TextField.changed(row.email, payload), invalid: false }
							: row,
					),
			}),
		PressedAdd: ($) =>
			$.model.rows.length >= MAX_INVITES
				? $.model
				: $.evolve({
						rows: (rows) => [...rows, emptyRow($.model.nextRowId)],
						nextRowId: (id) => id + 1,
					}),
		// The last row is emptied rather than removed: there is always a field.
		PressedRemove: ($, { rowId }) => {
			const rows = $.model.rows.filter((row) => row.id !== rowId)
			return rows.length > 0
				? $.evolve({ rows: () => rows })
				: $.evolve({ rows: () => [emptyRow($.model.nextRowId)], nextRowId: (id) => id + 1 })
		},
		PressedContinue: ($) => {
			if ($.model.isSending) return $.model
			const emails = filledEmails(textsOf($.model.rows))
			if (emails.length === 0) return $.emit(OnboardingStepEvents.Continued({ patch: {} }))
			const rows = $.model.rows.map((row) => ({ ...row, invalid: isInvalidEmail(row.email.text) }))
			if (rows.some((row) => row.invalid)) return $.evolve({ rows: () => rows })
			const { organizationId } = $.props
			return organizationId === null
				? $.run(
						ShowToast.make({
							toast: { intent: "error", title: "No active organization", description: null },
						}),
					)
				: $.evolve({ isSending: () => true }).run(SendInvites.make({ organizationId, emails }))
		},
		PressedBack: ($) => ($.model.isSending ? $.model : $.emit(OnboardingStepEvents.RequestedBack())),
		SucceededSendInvites: ($, { sent, failed }) =>
			$.model.isSending
				? $.evolve({ isSending: () => false })
						.run(ShowToast.make({ toast: { ...sentToast(sent, failed), description: null } }))
						.emit(OnboardingStepEvents.Continued({ patch: {} }))
				: $.model,
		FailedSendInvites: ($) =>
			$.evolve({ isSending: () => false }).run(
				ShowToast.make({
					toast: { intent: "error", title: "Failed to send invitations", description: null },
				}),
			),
	},
	view: (h, model) => {
		const isFull = model.rows.length >= MAX_INVITES
		const canRemove = model.rows.length > 1
		return StepFrame(
			h,
			{
				key: "invite",
				header: {
					title: "Invite your team",
					description: "Add the people you work with. You can always invite more later.",
				},
				navigation: {
					onContinue: InviteFormMessage.PressedContinue(),
					onBack: InviteFormMessage.PressedBack(),
					isLoading: model.isSending,
					continueLabel: hasSendableEmails(textsOf(model.rows)) ? "Send invites" : "Skip for now",
				},
			},
			h.stack.key("emails").children(
				// HAZEL-GAP(p4-field-label-hidden): today's field is named "Email N" for assistive tech only;
				// `textField` names a field only with a visible label, so the first row carries the
				// group's label and the rest go by their placeholder.
				...model.rows.map((row, index) =>
					h.stack
						.key(`invite-${row.id}`)
						.axis("horizontal")
						.align(index === 0 ? "end" : "start")
						.density("compact")
						.children(
							(index === 0 ? h.textField.label("Email addresses").autofocus() : h.textField)
								.placeholder("teammate@company.com")
								.inputKind("email")
								.value(row.email)
								.error(row.invalid ? "Enter a valid email address" : undefined)
								.on("change", (payload) =>
									InviteFormMessage.ChangedEmail({ rowId: row.id, payload }),
								)
								.on("submit", () => InviteFormMessage.PressedContinue()),
							canRemove
								? h.button
										.label("Remove email")
										.icon("close")
										.iconOnly()
										.variant("ghost")
										.on("press", InviteFormMessage.PressedRemove({ rowId: row.id }))
								: null,
						),
				),
				h.stack
					.key("more")
					.axis("horizontal")
					.align("center")
					.density("cozy")
					.children(
						h.button
							.key("add")
							.label("Add another")
							.icon("plus")
							.variant("outline")
							.size("small")
							.disabled(isFull)
							.on("press", InviteFormMessage.PressedAdd()),
						isFull
							? h.text
									.key("full")
									.role("caption")
									.tone("muted")
									.children(`That's ${MAX_INVITES}, the most at once. Invite more later.`)
							: null,
					),
			),
		)
	},
})

export const InviteForm = InviteFormNoDeps.pipe(Component.provide(SendInvites.layer))

/** The registry's entry: invites go to the user's organization (else the URL's). */
export const InviteStep = <Msg>(h: Hazel.H<Msg>, { flow, orgId, continued, back }: StepInput<Msg>) =>
	InviteForm(h, {
		key: "invite",
		props: { organizationId: flow.membership?.organizationId ?? orgId },
		onEmit: {
			Continued: ({ patch }) => continued(patch),
			RequestedBack: () => back,
		},
	})
