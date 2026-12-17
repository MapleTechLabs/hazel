/**
 * Create a server: a name and a URL slug, then the new server opens where the host enters one
 * (`SwitchOrganization`).
 */
import { Command, Component, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import { OrganizationId } from "@hazel/schema"
import { Tessera, TextField } from "@hazel/ui/vocabulary/index"
import { Effect, Schema } from "effect"
import { SwitchOrganization } from "../shell/Chrome"
import { closeModal, errorToast, ModalEvents, successToast, toast } from "./feedback"
import { catchCommonWith, type FailureMessage, toFailureMessage } from "../lib/failure-message"
import { modalServices } from "./services"

export const CreateOrganizationProps = Schema.Struct({})
export type CreateOrganizationProps = typeof CreateOrganizationProps.Type

export const CreateOrganizationModel = Schema.Struct({
	name: TextField.State,
	slug: TextField.State,
	/** Form-level `onChange` validation: both errors show after any edit or a submit. */
	touched: Schema.Boolean,
	submitting: Schema.Boolean,
})
export type CreateOrganizationModel = typeof CreateOrganizationModel.Type

export const CreateOrganizationMessage = UiSchema.TaggedEnum({
	ChangedName: { payload: TextField.ChangePayload },
	ChangedSlug: { payload: TextField.ChangePayload },
	PressedCreate: {},
	PressedCancel: {},
	DismissedDialog: {},
	SucceededCreateOrganization: { id: OrganizationId, slug: Schema.NullOr(Schema.String) },
	FailedCreateOrganization: {},
})
export type CreateOrganizationMessage = typeof CreateOrganizationMessage.Type

/** arktype `"string > 2"` (the API's rule), worded for the user. */
const lengthError = (field: string, value: string) =>
	value.length > 2 ? null : `${field} must be at least 3 characters`

export const errorsOf = (model: CreateOrganizationModel) =>
	model.touched
		? {
				name: lengthError("Server name", model.name.text),
				slug: lengthError("Server slug", model.slug.text),
			}
		: { name: null, slug: null }

const isValid = (model: CreateOrganizationModel) =>
	lengthError("", model.name.text) === null && lengthError("", model.slug.text) === null

const failedCreate = (copy: FailureMessage) =>
	toast(errorToast(copy)).pipe(Effect.as(CreateOrganizationMessage.FailedCreateOrganization()))

const ownCopy = {
	OrganizationSlugAlreadyExistsError: {
		title: "Slug already taken",
		description: "That workspace URL is already in use. Please choose a different one.",
	},
}

/** `organization.create` with the success toast; the modal then opens the new server. */
export class CreateOrganization extends Command.Service<CreateOrganization>()(
	"hazel/modals/CreateOrganization",
	{
		args: { name: Schema.String, slug: Schema.String },
		success: CreateOrganizationMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(
			modalServices,
			({ run }) =>
				({ name, slug }) =>
					run(
						Effect.gen(function* () {
							const client = yield* HazelRpc
							const result = yield* client("organization.create", {
								name,
								slug,
								logoUrl: null,
								settings: null,
								isPublic: false,
							})
							yield* toast(successToast("Server created successfully"))
							return CreateOrganizationMessage.SucceededCreateOrganization({
								id: result.data.id,
								slug: result.data.slug,
							})
						}).pipe(
							Effect.catchTag("OrganizationSlugAlreadyExistsError", () =>
								failedCreate(ownCopy.OrganizationSlugAlreadyExistsError),
							),
							catchCommonWith((reason) => failedCreate(toFailureMessage(reason))),
						),
					),
		),
	)
}

export const CreateOrganizationModalNoDeps = Tessera.component({
	name: "CreateOrganizationModal",
	props: CreateOrganizationProps,
	model: CreateOrganizationModel,
	message: CreateOrganizationMessage,
	events: ModalEvents,
	restore: (model) => ({ ...model, submitting: false }),
}).make({
	init: () => ({ name: TextField.empty, slug: TextField.empty, touched: false, submitting: false }),
	update: {
		ChangedName: ($, { payload }) =>
			$.evolve({ name: (name) => TextField.changed(name, payload), touched: true }),
		ChangedSlug: ($, { payload }) =>
			$.evolve({ slug: (slug) => TextField.changed(slug, payload), touched: true }),
		PressedCreate: ($) => {
			if (!isValid($.model)) return $.evolve({ touched: true })
			if ($.model.submitting) return $.model
			return $.evolve({ submitting: true }).run(
				CreateOrganization.make({ name: $.model.name.text, slug: $.model.slug.text }),
			)
		},
		PressedCancel: ($) => $.emit(closeModal),
		DismissedDialog: ($) => $.emit(closeModal),
		SucceededCreateOrganization: ($, { id, slug }) =>
			$.run(SwitchOrganization.make({ organizationId: id, slug })).emit(closeModal),
		FailedCreateOrganization: ($) => $.evolve({ submitting: false }),
	},
	view: (h, model) => {
		const errors = errorsOf(model)
		return h.dialog
			.open(true)
			.size("large")
			.title("Create a server")
			.description("Give your server a name and a URL slug.")
			.on("dismiss", CreateOrganizationMessage.DismissedDialog())
			.children(
				// HAZEL-GAP(p4-field-prefix-icon): today's name field leads with the servers icon.
				h.textField
					.label("Server name")
					.placeholder("Acme Corp")
					.value(model.name)
					.error(errors.name ?? undefined)
					.on("change", (payload) => CreateOrganizationMessage.ChangedName({ payload })),
				h.textField
					.label("Server slug")
					.placeholder("acme-corp")
					.description("A unique identifier for your server URL (e.g., yourapp.com/acme-corp)")
					.value(model.slug)
					.error(errors.slug ?? undefined)
					.on("change", (payload) => CreateOrganizationMessage.ChangedSlug({ payload })),
			)
			.actions(
				h.button
					.label("Cancel")
					.variant("outline")
					.on("press", CreateOrganizationMessage.PressedCancel()),
				h.button
					.label(model.submitting ? "Creating..." : "Create server")
					.disabled(errors.name !== null || errors.slug !== null || model.submitting)
					.on("press", CreateOrganizationMessage.PressedCreate()),
			)
	},
})

export const CreateOrganizationModal = CreateOrganizationModalNoDeps.pipe(
	Component.provide(CreateOrganization.layer),
)
