// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The "create your workspace" form: a name and the URL it lives at, which follows the name until it
 * is edited by hand. Creating it makes the user its owner. The form says what it made (`Created`)
 * and its host decides what follows: the pages load the new workspace in full, onboarding's
 * `workspace` step moves on with it. Inside a flow (`inFlow`) it draws as a step, with Back.
 *
 * A `suggestion` (the company at the user's email domain) fills the name while it is still blank,
 * and offers the company's logo as the workspace's, which the user can decline.
 */
import { Command, Subscription, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import { WorkspaceSuggestion } from "@hazel/domain/rpc"
import { OrganizationId } from "@hazel/schema"
import { Hazel, TextField } from "@hazel/ui/vocabulary/index"
import { Effect, Match, Schema, Stream } from "effect"
import { initialsOf } from "../../activity/format"
import { StepFrame } from "../../onboarding/components/StepLayout"

/** Why `organization.create` failed: the URL is taken, or anything else. */
export const CreateWorkspaceFailure = Schema.Literals(["SlugTaken", "Other"])
export type CreateWorkspaceFailure = typeof CreateWorkspaceFailure.Type

/** The workspace the form made. */
export const CreatedWorkspace = Schema.Struct({
	organizationId: OrganizationId,
	name: Schema.String,
	slug: Schema.String,
	logoUrl: Schema.NullOr(Schema.String),
})
export type CreatedWorkspace = typeof CreatedWorkspace.Type

/** What the form tells its host. */
export const CreateWorkspaceEvents = UiSchema.TaggedEnum({
	Created: { workspace: CreatedWorkspace },
	/** Back was pressed (`inFlow`). */
	RequestedBack: {},
})
export type CreateWorkspaceEvents = typeof CreateWorkspaceEvents.Type

/**
 * `Invalid`: a submit was blocked by the fields, so their errors show from then on. `Submitting`
 * stays until the host has moved on with the new workspace.
 */
export const Submission = UiSchema.TaggedEnum({
	NotSubmitted: {},
	Invalid: {},
	Submitting: {},
	Failed: { reason: CreateWorkspaceFailure },
})
export type Submission = typeof Submission.Type

export const CreateWorkspaceMessage = UiSchema.TaggedEnum({
	ChangedName: { payload: TextField.ChangePayload },
	ChangedSlug: { payload: TextField.ChangePayload },
	PressedCreate: {},
	PressedBack: {},
	/** The suggestion is here (it may arrive after the form opened). */
	ArrivedSuggestion: { name: Schema.String },
	PressedRemoveLogo: {},
	SucceededCreate: { workspace: CreatedWorkspace },
	FailedCreate: { reason: CreateWorkspaceFailure },
})
export type CreateWorkspaceMessage = typeof CreateWorkspaceMessage.Type

export const CreateWorkspaceProps = Schema.Struct({
	/** The host the workspace URL is shown under (`hazel.sh`). */
	shareHost: Schema.String,
	/** A step of onboarding's flow: its heading, the fields, then Back and "Create workspace". */
	inFlow: Schema.optionalKey(Schema.Boolean),
	/** The company at the user's email domain, to start the form from; none on most pages. */
	suggestion: Schema.optionalKey(Schema.NullOr(WorkspaceSuggestion)),
})
export type CreateWorkspaceProps = typeof CreateWorkspaceProps.Type

export const CreateWorkspaceModel = Schema.Struct({
	name: TextField.State,
	slug: TextField.State,
	/** Once the slug is edited by hand it stops following the name. */
	isSlugEdited: Schema.Boolean,
	/** The suggestion's logo becomes the workspace's, until the user removes it. */
	usesSuggestedLogo: Schema.Boolean,
	submission: Submission,
})
export type CreateWorkspaceModel = typeof CreateWorkspaceModel.Type

/** `organization.create` with the user as owner. */
export class CreateOrganization extends Command.Service<CreateOrganization>()(
	"hazel/org/CreateOrganization",
	{
		args: { name: Schema.String, slug: Schema.String, logoUrl: Schema.NullOr(Schema.String) },
		success: CreateWorkspaceMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return ({ name, slug, logoUrl }) =>
				rpc("organization.create", {
					name,
					slug,
					logoUrl,
					settings: null,
					isPublic: false,
				}).pipe(
					Effect.map(({ data }) =>
						CreateWorkspaceMessage.SucceededCreate({
							workspace: {
								organizationId: data.id,
								name: data.name,
								slug: data.slug ?? slug,
								logoUrl: data.logoUrl,
							},
						}),
					),
					Effect.catchTags({
						OrganizationSlugAlreadyExistsError: () =>
							Effect.succeed(CreateWorkspaceMessage.FailedCreate({ reason: "SlugTaken" })),
					}),
					// BOUNDARY: every other failure (offline, signed out, the server) reads the same here.
					Effect.tapCause((cause) => Effect.logWarning("create workspace failed", cause)),
					Effect.catchCause(() =>
						Effect.succeed(CreateWorkspaceMessage.FailedCreate({ reason: "Other" })),
					),
				)
		}),
	)
}

/** `Acme Corp!` to `acme-corp`. */
export const slugify = (value: string) =>
	value
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48)

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

export const nameError = (name: string) =>
	name.trim().length >= 2 ? null : "Enter a name with at least 2 characters"

export const slugError = (slug: string) =>
	slug.length >= 3 && SLUG_PATTERN.test(slug)
		? null
		: "Use at least 3 lowercase letters, numbers or hyphens"

/** Where a workspace lives, as the form and onboarding show it: `hazel.sh/acme`. */
export const workspaceUrl = (shareHost: string, slug: string) => `${shareHost}/${slug}`

const isSlugTaken = (submission: Submission) =>
	submission._tag === "Failed" && submission.reason === "SlugTaken"

/** A new slug may be free: drop the taken verdict, keeping the field errors on. */
const afterSlugChange = (model: CreateWorkspaceModel, slug: string): Submission =>
	isSlugTaken(model.submission) && slug !== model.slug.text ? Submission.Invalid() : model.submission

/** The suggestion's logo, while the user keeps it. */
const suggestedLogoOf = (model: CreateWorkspaceModel, props: CreateWorkspaceProps): string | null =>
	model.usesSuggestedLogo ? (props.suggestion?.logoUrl ?? null) : null

const failureText = (reason: CreateWorkspaceFailure) =>
	Match.value(reason).pipe(
		Match.when("SlugTaken", () => "That URL is taken. Try another."),
		Match.orElse(() => "We couldn't create the workspace. Check your connection and try again."),
	)

export const CreateWorkspace = Hazel.component({
	name: "CreateWorkspace",
	props: CreateWorkspaceProps,
	model: CreateWorkspaceModel,
	message: CreateWorkspaceMessage,
	events: CreateWorkspaceEvents,
	// Back in the flow after a create that was in flight: it is not running any more.
	restore: (model) =>
		model.submission._tag === "Submitting" ? { ...model, submission: Submission.NotSubmitted() } : model,
}).make({
	init: () => ({
		name: TextField.empty,
		slug: TextField.empty,
		isSlugEdited: false,
		usesSuggestedLogo: true,
		submission: Submission.NotSubmitted(),
	}),
	update: {
		ChangedName: ($, { payload }) => {
			const name = TextField.changed($.model.name, payload)
			const slug = $.model.isSlugEdited ? $.model.slug : TextField.set($.model.slug, slugify(name.text))
			return $.set({ ...$.model, name, slug, submission: afterSlugChange($.model, slug.text) })
		},
		ChangedSlug: ($, { payload }) => {
			const typed = TextField.changed($.model.slug, payload)
			const lower = typed.text.toLowerCase()
			const slug = lower === typed.text ? typed : TextField.set(typed, lower)
			return $.set({
				...$.model,
				slug,
				isSlugEdited: true,
				submission: afterSlugChange($.model, lower),
			})
		},
		// Only into a blank name: a suggestion never replaces what the user typed.
		ArrivedSuggestion: ($, { name: suggested }) => {
			if ($.model.name.text.trim() !== "") return $.model
			const name = TextField.set($.model.name, suggested)
			const slug = $.model.isSlugEdited ? $.model.slug : TextField.set($.model.slug, slugify(suggested))
			return $.set({ ...$.model, name, slug, submission: afterSlugChange($.model, slug.text) })
		},
		PressedRemoveLogo: ($) => $.evolve({ usesSuggestedLogo: () => false }),
		PressedCreate: ($) => {
			const { name, slug, submission } = $.model
			if (submission._tag === "Submitting") return $.model
			if (nameError(name.text) !== null || slugError(slug.text) !== null)
				return $.evolve({ submission: () => Submission.Invalid() })
			return $.evolve({ submission: () => Submission.Submitting() }).run(
				CreateOrganization.make({
					name: name.text.trim(),
					slug: slug.text,
					logoUrl: suggestedLogoOf($.model, $.props),
				}),
			)
		},
		PressedBack: ($) =>
			$.model.submission._tag === "Submitting"
				? $.model
				: $.emit(CreateWorkspaceEvents.RequestedBack()),
		SucceededCreate: ($, { workspace }) => $.emit(CreateWorkspaceEvents.Created({ workspace })),
		FailedCreate: ($, { reason }) => $.evolve({ submission: () => Submission.Failed({ reason }) }),
	},
	subscriptions: ({ props }) => {
		const name = props.suggestion?.name ?? null
		return name === null
			? []
			: [
					Subscription.make("suggestion", [name], ([suggested]) =>
						Stream.make(CreateWorkspaceMessage.ArrivedSuggestion({ name: suggested })),
					),
				]
	},
	view: (h, model) => {
		const suggestion = h.props.suggestion ?? null
		const logo = suggestedLogoOf(model, h.props)
		const isSuggestedName = suggestion !== null && model.name.text.trim() === suggestion.name
		const showsErrors = model.submission._tag !== "NotSubmitted"
		const isSubmitting = model.submission._tag === "Submitting"
		const nameInvalid = showsErrors ? nameError(model.name.text) : null
		const slugInvalid = showsErrors
			? (slugError(model.slug.text) ??
				(isSlugTaken(model.submission) ? failureText("SlugTaken") : null))
			: null
		const failure =
			model.submission._tag === "Failed" && model.submission.reason !== "SlugTaken"
				? model.submission.reason
				: null
		const fields = h.stack.key("create-workspace").children(
			// The company found at the user's email domain: its logo will be the workspace's.
			suggestion === null || logo === null
				? null
				: h.frame
						.key("suggestion")
						.surface("flush")
						.children(
							h.item
								.title(suggestion.name)
								.subtitle(`Found from ${suggestion.domain}. We'll use this logo.`)
								.subtitleLines("2")
								.leadingSize("large")
								.leading(
									h.avatar
										.name(suggestion.name)
										.initials(initialsOf(suggestion.name))
										.src(logo)
										.size("medium"),
								)
								.trailing(
									h.button
										.label("Remove logo")
										.variant("ghost")
										.size("xsmall")
										.on("press", CreateWorkspaceMessage.PressedRemoveLogo()),
								),
						),
			h.textField
				.label("Workspace name")
				.placeholder("Acme")
				.description(
					isSuggestedName
						? `Suggested from ${suggestion.domain}. Change it if it's not right.`
						: "Your company or team's name.",
				)
				.autofocus()
				.value(model.name)
				.error(nameInvalid ?? undefined)
				.on("change", (payload) => CreateWorkspaceMessage.ChangedName({ payload }))
				.on("submit", () => CreateWorkspaceMessage.PressedCreate()),
			h.textField
				.label("Workspace URL")
				.prefix(`${h.props.shareHost}/`)
				.placeholder("acme")
				.description("Lowercase letters, numbers and hyphens. You can change it later.")
				.value(model.slug)
				.error(slugInvalid ?? undefined)
				.on("change", (payload) => CreateWorkspaceMessage.ChangedSlug({ payload }))
				.on("submit", () => CreateWorkspaceMessage.PressedCreate()),
			failure === null ? null : h.text.role("label").tone("danger").children(failureText(failure)),
		)
		if (h.props.inFlow === true)
			return StepFrame(
				h,
				{
					key: "workspace",
					header: {
						title: "Create your workspace",
						description: "Your team's home in Hazel: its channels, people and history.",
					},
					navigation: {
						onContinue: CreateWorkspaceMessage.PressedCreate(),
						onBack: CreateWorkspaceMessage.PressedBack(),
						continueLabel: "Create workspace",
						isLoading: isSubmitting,
					},
				},
				fields,
			)
		return h.stack
			.key("create")
			.density("relaxed")
			.children(
				fields,
				h.button
					.label("Create workspace")
					.loading(isSubmitting)
					.disabled(isSubmitting)
					.on("press", CreateWorkspaceMessage.PressedCreate()),
			)
	},
})
