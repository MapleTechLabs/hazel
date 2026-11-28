// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `/$orgSlug/my-settings/profile` (today's `page/my-settings/profile`): the profile picture (picked,
 * cropped to a square in a dialog, uploaded; or removed), the name and the time zone. The form
 * starts from the session's user and the stored time zone (else the browser's); Save sends the three
 * in one `user.update`. The host keys the page by user, so another user starts a fresh form.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import type { HazelRpc } from "@hazel/client-data"
import { UserId } from "@hazel/schema"
import { Hazel, TextField } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Schema, Stream } from "effect"
import { RefreshCurrentUser, ShowToast } from "../../../app/requests"
import { Session } from "../../../app/session"
import { detectBrowserTimezone, getTimezones } from "../../../lib/utils/timezone"
import { errorToast, successToast } from "../../../modals/feedback"
import {
	ImageUploads,
	isUploadProblem,
	PickedImage,
	UploadFailure,
	uploadProblemMessage,
	validateUploadFile,
} from "../../../settings/shared/upload"
import { SettingsPage } from "../../components"
import { ImageCrop } from "../../ImageCrop"
import { AvatarCropper, CropSource } from "../../platform"
import { UpdateUserFailure, updateUser, updateUserCopy, userTimezoneOf } from "../../user"
import { calculateInitialCrop, CropRect } from "./crop"

/** The form's values, and what Save sends. */
export const FormValues = Schema.Struct({
	firstName: Schema.String,
	lastName: Schema.String,
	timezone: Schema.NullOr(Schema.String),
})
export type FormValues = typeof FormValues.Type

/** The crop dialog: opening the picked image, ready to crop, or cropping (saving). */
export const CropState = UiSchema.TaggedEnum({
	Idle: {},
	/** `loadId` tells this open's result apart from an earlier, cancelled pick's. */
	Loading: { loadId: Schema.Finite, image: PickedImage },
	Ready: { image: PickedImage, source: CropSource, crop: CropRect },
	Processing: { image: PickedImage, source: CropSource, crop: CropRect },
})
export type CropState = typeof CropState.Type

/** The avatar write in flight: an upload or a removal, never both. */
export const AvatarAction = Schema.Literals(["Idle", "Uploading", "Resetting"])
export type AvatarAction = typeof AvatarAction.Type

/** Why the avatar did not change: the upload failed, or `user.update` did. */
export const UploadAvatarFailure = Schema.Union([UploadFailure, Schema.Literal("UserNotFound")])
export type UploadAvatarFailure = typeof UploadAvatarFailure.Type

export const ProfileMessage = UiSchema.TaggedEnum({
	UpdatedStoredTimezone: { timezone: Schema.NullOr(Schema.String) },
	DetectedBrowserTimezone: { timezone: Schema.String },
	ChangedFirstName: { payload: TextField.ChangePayload },
	ChangedLastName: { payload: TextField.ChangePayload },
	SelectedTimezone: { value: Schema.String },
	PressedSave: {},
	/** `values` are the saved ones, the form's new starting point. */
	SucceededSave: { values: FormValues },
	FailedSave: { reason: UpdateUserFailure },
	PressedAvatar: {},
	PickedAvatar: { image: Schema.NullOr(PickedImage) },
	OpenedCrop: { loadId: Schema.Finite, source: CropSource },
	FailedOpenCrop: { loadId: Schema.Finite },
	ChangedCrop: { crop: CropRect },
	PressedCancelCrop: {},
	PressedSaveCrop: {},
	CroppedAvatar: { image: PickedImage },
	FailedCrop: {},
	SucceededUploadAvatar: {},
	FailedUploadAvatar: { reason: UploadAvatarFailure },
	PressedResetAvatar: {},
	SucceededResetAvatar: {},
	FailedResetAvatar: { reason: UpdateUserFailure },
	ReleasedCrop: {},
})
export type ProfileMessage = typeof ProfileMessage.Type
const M = ProfileMessage

/** `detectBrowserTimezone()`, the form's fallback time zone, read outside `init` and `update`. */
export class ReadBrowserTimezone extends Command.Service<ReadBrowserTimezone>()(
	"hazel/my-settings/ReadBrowserTimezone",
	{ args: {}, success: ProfileMessage },
) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.sync(() => M.DetectedBrowserTimezone({ timezone: detectBrowserTimezone() })),
		),
	)
}

export class PickAvatar extends Command.Service<PickAvatar>()("hazel/my-settings/PickAvatar", {
	args: {},
	success: ProfileMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(ImageUploads),
			(uploads) => () => Effect.map(uploads.pick("avatar"), (image) => M.PickedAvatar({ image })),
		),
	)
}

/** Opens the picked image for the crop: its natural size, and the largest centred square. */
export class OpenCrop extends Command.Service<OpenCrop>()("hazel/my-settings/OpenCrop", {
	args: { loadId: Schema.Finite, image: PickedImage },
	success: ProfileMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(AvatarCropper),
			(cropper) =>
				({ loadId, image }) =>
					cropper.open(image).pipe(
						Effect.map((source) => M.OpenedCrop({ loadId, source })),
						Effect.catchTag("CropFailedError", () =>
							Effect.succeed(M.FailedOpenCrop({ loadId })),
						),
					),
		),
	)
}

export class ReleaseCrop extends Command.Service<ReleaseCrop>()("hazel/my-settings/ReleaseCrop", {
	args: { image: PickedImage, source: CropSource },
	success: ProfileMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(AvatarCropper),
			(cropper) =>
				({ image, source }) =>
					Effect.as(cropper.release(image, source), M.ReleasedCrop()),
		),
	)
}

export class CropAvatar extends Command.Service<CropAvatar>()("hazel/my-settings/CropAvatar", {
	args: { image: PickedImage, source: CropSource, crop: CropRect },
	success: ProfileMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(AvatarCropper),
			(cropper) =>
				({ image, source, crop }) =>
					cropper.crop(image, source, crop).pipe(
						Effect.map((cropped) => M.CroppedAvatar({ image: cropped })),
						Effect.catchTag("CropFailedError", () => Effect.succeed(M.FailedCrop())),
					),
		),
	)
}

/** Stores the cropped image, then points the user's avatar at it (`useProfilePictureUpload`). */
export class UploadAvatar extends Command.Service<UploadAvatar>()("hazel/my-settings/UploadAvatar", {
	args: { userId: UserId, image: PickedImage },
	success: ProfileMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const uploads = yield* ImageUploads
			const context = yield* Effect.context<HazelRpc>()
			return ({ userId, image }) =>
				uploads.upload({ _tag: "UserAvatar" }, image).pipe(
					Effect.mapError((error): UploadAvatarFailure => error.failure),
					Effect.flatMap((avatarUrl) => updateUser({ id: userId, avatarUrl })),
					Effect.match({
						onSuccess: () => M.SucceededUploadAvatar(),
						onFailure: (reason) => M.FailedUploadAvatar({ reason }),
					}),
					Effect.provide(context),
				)
		}),
	)
}

export class ResetAvatar extends Command.Service<ResetAvatar>()("hazel/my-settings/ResetAvatar", {
	args: { userId: UserId },
	success: ProfileMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.context<HazelRpc>(),
			(context) =>
				({ userId }) =>
					updateUser({ id: userId, avatarUrl: null }).pipe(
						Effect.match({
							onSuccess: () => M.SucceededResetAvatar(),
							onFailure: (reason) => M.FailedResetAvatar({ reason }),
						}),
						Effect.provide(context),
					),
		),
	)
}

/** Name and time zone in one `user.update`. */
export class SaveProfile extends Command.Service<SaveProfile>()("hazel/my-settings/SaveProfile", {
	args: { userId: UserId, values: FormValues },
	success: ProfileMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.context<HazelRpc>(),
			(context) =>
				({ userId, values }) =>
					updateUser({ id: userId, ...values }).pipe(
						Effect.match({
							onSuccess: () => M.SucceededSave({ values }),
							onFailure: (reason) => M.FailedSave({ reason }),
						}),
						Effect.provide(context),
					),
		),
	)
}

const NAME_MAX = 100

/** `user.update` takes a non-empty first name and at most 100 characters for either name. */
export const nameError = (label: string, text: string): string | null =>
	text === ""
		? `${label} is required`
		: text.length > NAME_MAX
			? `${label} must be at most ${NAME_MAX} characters`
			: null

export const ProfileModel = Schema.Struct({
	/** The values the form started from, rebased on a successful save; it is dirty when it differs. */
	defaults: FormValues,
	firstName: TextField.State,
	lastName: TextField.State,
	/** A name's error shows once it was edited, or Save was pressed. */
	checked: Schema.Boolean,
	timezone: Schema.NullOr(Schema.String),
	/** Read once by a Command at init; the form falls back to it without a stored time zone. */
	browserTimezone: Schema.NullOr(Schema.String),
	saving: Schema.Boolean,
	avatarAction: AvatarAction,
	crop: CropState,
	/** The last crop open started; each pick takes the next id. */
	cropLoadId: Schema.Finite,
})
export type ProfileModel = typeof ProfileModel.Type

export const isDirty = (model: ProfileModel): boolean =>
	model.firstName.text !== model.defaults.firstName ||
	model.lastName.text !== model.defaults.lastName ||
	model.timezone !== model.defaults.timezone

const isInvalid = (model: ProfileModel) =>
	nameError("First name", model.firstName.text) !== null ||
	nameError("Last name", model.lastName.text) !== null

/** Save is offered for a changed, valid form while none is saving. */
export const isSaveDisabled = (model: ProfileModel): boolean =>
	!isDirty(model) || model.saving || isInvalid(model)

export const ProfileProps = Schema.Struct({ session: Session })
export type ProfileProps = typeof ProfileProps.Type

/** The form from the session's user and `timezone`, as if just loaded. */
const formFor = (model: ProfileModel, session: Session, timezone: string | null): ProfileModel => {
	const defaults: FormValues = {
		firstName: session.user?.firstName ?? "",
		lastName: session.user?.lastName ?? "",
		timezone: timezone ?? model.browserTimezone,
	}
	return {
		...model,
		defaults,
		firstName: TextField.set(model.firstName, defaults.firstName),
		lastName: TextField.set(model.lastName, defaults.lastName),
		checked: false,
		timezone: defaults.timezone,
	}
}

let timezoneOptions: ReadonlyArray<{ readonly value: string; readonly label: string }> | undefined
/** Every IANA time zone, read once (the list is long). */
const timezonesOf = () => {
	timezoneOptions ??= getTimezones().map((zone) => ({ value: zone.id, label: zone.label }))
	return timezoneOptions
}

const ProfileDef = Hazel.component({
	name: "ProfilePage",
	props: ProfileProps,
	model: ProfileModel,
	message: ProfileMessage,
	// After Back no write runs and the crop dialog is gone (its image went with the page).
	restore: (model) => ({ ...model, saving: false, avatarAction: "Idle" as const, crop: CropState.Idle() }),
})

type H = Parameters<Parameters<typeof ProfileDef.make>[0]["view"]>[0]
type Dollar = Component.Update<ProfileModel, ProfileMessage, never, ProfileProps>

const toast = (title: string, description: string | null = null) =>
	ShowToast.make({ toast: errorToast({ title, description: description ?? undefined }) })

/** Closes the crop dialog and lets its image go. */
const closeCrop = ($: Dollar, model: ProfileModel) => {
	const crop = model.crop
	const closed = $.set({ ...model, crop: CropState.Idle() })
	if (crop._tag === "Ready" || crop._tag === "Processing")
		return closed.run(ReleaseCrop.make({ image: crop.image, source: crop.source }))
	return closed
}

const uploadAvatarCopy = (reason: UploadAvatarFailure) =>
	isUploadProblem(reason)
		? uploadProblemMessage("avatar", reason)
		: { title: "Upload failed", description: updateUserCopy(reason).description }

const avatarBlock = (h: H, model: ProfileModel) => {
	const user = h.props.session.user
	const name = user === null ? "" : `${user.firstName} ${user.lastName}`.trim()
	const isUploading = model.avatarAction === "Uploading"
	const avatar = h.avatar
		.name(name)
		.src(user?.avatarUrl ?? undefined)
		.size("xlarge")
	// HAZEL-GAP(p4-avatar-upload): today's 96px picture is a button with an edit glyph over a scrim on
	// hover (always on phones), takes a dropped image, and shows a bar while it uploads; `avatar` has
	// `press` only.
	return h.stack
		.axis("horizontal")
		.align("center")
		.children(
			isUploading ? avatar : avatar.on("press", M.PressedAvatar()),
			h.stack
				.density("tight")
				.align("start")
				.children(
					isUploading
						? h.stack
								.axis("horizontal")
								.align("center")
								.density("compact")
								.children(
									h.progress.style("spinner").label("Uploading..."),
									h.text.role("label").tone("muted").children("Uploading..."),
								)
						: h.button
								.label("Change picture")
								.variant("outline")
								.size("small")
								.on("press", M.PressedAvatar()),
					h.text.role("caption").tone("muted").children("JPG, PNG or WebP. Max 5MB."),
					h.button
						.label(model.avatarAction === "Resetting" ? "Removing..." : "Remove photo")
						.variant("quiet")
						.size("xsmall")
						.disabled(model.avatarAction !== "Idle")
						.on("press", M.PressedResetAvatar()),
				),
		)
}

const cropDialog = (h: H, model: ProfileModel) => {
	const crop = model.crop
	const isProcessing = crop._tag === "Processing"
	const ready = crop._tag === "Ready" || crop._tag === "Processing" ? crop : null
	return (
		h.dialog
			.key("profile:crop")
			.open(crop._tag !== "Idle")
			.title("Crop profile picture")
			.size("large")
			// Cancel waits while the crop is saving.
			.on("dismiss", M.PressedCancelCrop())
			.children(
				ready === null
					? h.progress.style("spinner").label("Loading image")
					: ImageCrop(h, {
							src: ready.source.src,
							width: ready.source.width,
							height: ready.source.height,
							crop: ready.crop,
							onChange: (rect) => M.ChangedCrop({ crop: rect }),
						}),
			)
			.actions(
				h.button
					.label("Cancel")
					.variant("outline")
					.disabled(isProcessing)
					.on("press", M.PressedCancelCrop()),
				h.button
					.label(isProcessing ? "Saving..." : "Save")
					.loading(isProcessing)
					.disabled(ready === null || isProcessing || model.avatarAction !== "Idle")
					.on("press", M.PressedSaveCrop()),
			)
	)
}

export const ProfilePageNoDeps = ProfileDef.make({
	init: ($) =>
		$.set(
			formFor(
				{
					defaults: { firstName: "", lastName: "", timezone: null },
					firstName: TextField.empty,
					lastName: TextField.empty,
					checked: false,
					timezone: null,
					browserTimezone: null,
					saving: false,
					avatarAction: "Idle",
					crop: CropState.Idle(),
					cropLoadId: 0,
				},
				$.props.session,
				null,
			),
		).run(ReadBrowserTimezone.make({})),
	update: {
		// The stored time zone resets an untouched form; a form being edited keeps its values.
		UpdatedStoredTimezone: ($, { timezone }) =>
			isDirty($.model) || timezone === null || timezone === $.model.defaults.timezone
				? $.model
				: $.set(formFor($.model, $.props.session, timezone)),
		// Only an untouched form without a stored time zone falls back to the browser's.
		DetectedBrowserTimezone: ($, { timezone }) => {
			const next = { ...$.model, browserTimezone: timezone }
			return isDirty($.model) || $.model.defaults.timezone !== null
				? $.set(next)
				: $.set(formFor(next, $.props.session, null))
		},
		ChangedFirstName: ($, { payload }) =>
			$.evolve({ firstName: (field) => TextField.changed(field, payload), checked: true }),
		ChangedLastName: ($, { payload }) =>
			$.evolve({ lastName: (field) => TextField.changed(field, payload), checked: true }),
		SelectedTimezone: ($, { value }) => $.evolve({ timezone: value }),
		// Every error shows on submit, edited or not; a valid, changed form saves.
		PressedSave: ($) => {
			const userId = $.props.session.user?.id
			const checked = { ...$.model, checked: true }
			if (userId === undefined || $.model.saving || !isDirty($.model) || isInvalid($.model))
				return $.set(checked)
			const values: FormValues = {
				firstName: $.model.firstName.text,
				lastName: $.model.lastName.text,
				timezone: $.model.timezone,
			}
			return $.set({ ...checked, saving: true }).run(SaveProfile.make({ userId, values }))
		},
		// The session's user (the sidebar's name, the phone's account) is read again with the toast.
		SucceededSave: ($, { values }) =>
			$.evolve({ saving: false, defaults: values }).run(
				RefreshCurrentUser.make({ toast: successToast("Profile updated successfully") }),
			),
		FailedSave: ($, { reason }) =>
			$.evolve({ saving: false }).run(
				toast("Failed to update profile", updateUserCopy(reason).description ?? null),
			),
		PressedAvatar: ($) => ($.model.avatarAction === "Uploading" ? $.model : $.run(PickAvatar.make({}))),
		PickedAvatar: ($, { image }) => {
			if (image === null) return $.model
			const problem = validateUploadFile("avatar", image)
			if (problem !== null)
				return $.run(ShowToast.make({ toast: errorToast(uploadProblemMessage("avatar", problem)) }))
			const loadId = $.model.cropLoadId + 1
			return $.evolve({ crop: CropState.Loading({ loadId, image }), cropLoadId: loadId }).run(
				OpenCrop.make({ loadId, image }),
			)
		},
		OpenedCrop: ($, { loadId, source }) => {
			const crop = $.model.crop
			if (crop._tag === "Loading" && crop.loadId === loadId)
				return $.evolve({
					crop: CropState.Ready({
						image: crop.image,
						source,
						crop: calculateInitialCrop(source.width, source.height),
					}),
				})
			return $.model
		},
		FailedOpenCrop: ($, { loadId }) =>
			$.model.crop._tag === "Loading" && $.model.crop.loadId === loadId
				? $.evolve({ crop: CropState.Idle() }).run(
						toast("Could not open the image", "Please choose another image."),
					)
				: $.model,
		ChangedCrop: ($, { crop }) => {
			const state = $.model.crop
			return state._tag === "Ready" ? $.evolve({ crop: CropState.Ready({ ...state, crop }) }) : $.model
		},
		PressedCancelCrop: ($) => ($.model.crop._tag === "Processing" ? $.model : closeCrop($, $.model)),
		// A removal in flight finishes first: one avatar write at a time.
		PressedSaveCrop: ($) => {
			const crop = $.model.crop
			return crop._tag === "Ready" && $.model.avatarAction === "Idle"
				? $.evolve({ crop: CropState.Processing(crop) }).run(
						CropAvatar.make({ image: crop.image, source: crop.source, crop: crop.crop }),
					)
				: $.model
		},
		CroppedAvatar: ($, { image }) => {
			const userId = $.props.session.user?.id
			if ($.model.crop._tag !== "Processing") return $.model
			if (userId === undefined) return closeCrop($, $.model)
			return closeCrop($, { ...$.model, avatarAction: "Uploading" }).run(
				UploadAvatar.make({ userId, image }),
			)
		},
		FailedCrop: ($) => {
			const crop = $.model.crop
			return crop._tag === "Processing"
				? $.evolve({ crop: CropState.Ready(crop) }).run(
						toast("Could not crop the image", "Please try again."),
					)
				: $.model
		},
		// The avatar is the session's: `user.me` again, then the toast.
		SucceededUploadAvatar: ($) =>
			$.evolve({ avatarAction: "Idle" }).run(
				RefreshCurrentUser.make({ toast: successToast("Profile picture updated") }),
			),
		FailedUploadAvatar: ($, { reason }) =>
			$.evolve({ avatarAction: "Idle" }).run(
				ShowToast.make({ toast: errorToast(uploadAvatarCopy(reason)) }),
			),
		PressedResetAvatar: ($) => {
			const userId = $.props.session.user?.id
			return $.model.avatarAction !== "Idle" || userId === undefined
				? $.model
				: $.evolve({ avatarAction: "Resetting" }).run(ResetAvatar.make({ userId }))
		},
		SucceededResetAvatar: ($) =>
			$.evolve({ avatarAction: "Idle" }).run(
				RefreshCurrentUser.make({ toast: successToast("Profile picture removed") }),
			),
		FailedResetAvatar: ($, { reason }) =>
			$.evolve({ avatarAction: "Idle" }).run(
				toast("Failed to remove profile picture", updateUserCopy(reason).description ?? null),
			),
		ReleasedCrop: ($) => $.model,
	},
	subscriptions: ({ props }) => {
		const userId = props.session.user?.id ?? null
		return [
			Subscription.make("storedTimezone", [userId], ([id]) =>
				id === null
					? Stream.empty
					: userTimezoneOf(id, (timezone) => M.UpdatedStoredTimezone({ timezone })),
			),
		]
	},
	view: (h, model) => {
		const firstNameError = model.checked ? nameError("First name", model.firstName.text) : null
		const lastNameError = model.checked ? nameError("Last name", model.lastName.text) : null
		return SettingsPage(
			h,
			{
				id: "my-settings-profile",
				title: "Profile",
				subtitle: "Manage your profile information and preferences.",
			},
			h.stack
				.density("compact")
				.children(h.text.role("label").strong().children("Profile picture"), avatarBlock(h, model)),
			// HAZEL-GAP(p4-field-width): today's form is a 576px column (`max-w-xl`), the names side by side.
			h.grid.columns("2").children(
				h.textField
					.label("First name")
					.required()
					.value(model.firstName)
					.error(firstNameError ?? undefined)
					.on("change", (payload) => M.ChangedFirstName({ payload }))
					.on("submit", () => M.PressedSave()),
				h.textField
					.label("Last name")
					.required()
					.value(model.lastName)
					.error(lastNameError ?? undefined)
					.on("change", (payload) => M.ChangedLastName({ payload }))
					.on("submit", () => M.PressedSave()),
			),
			// HAZEL-GAP(p4-field-leading-icon): today's disabled email field leads with an envelope glyph.
			h.textField
				.label("Email address")
				.inputKind("email")
				.disabled()
				.value({ text: h.props.session.user?.email ?? "", rev: 0, edit: 0 }),
			h.select
				.label("Timezone")
				.placeholder("Select timezone...")
				.searchable()
				.options(timezonesOf())
				.value(model.timezone ?? undefined)
				.on("change", ({ value }) => M.SelectedTimezone({ value })),
			h.stack.axis("horizontal").children(
				h.spacer,
				h.button
					.label(model.saving ? "Saving..." : "Save")
					.disabled(isSaveDisabled(model))
					.on("press", M.PressedSave()),
			),
			cropDialog(h, model),
		)
	},
})

export const profileLayer = Layer.mergeAll(
	ReadBrowserTimezone.layer,
	PickAvatar.layer,
	OpenCrop.layer,
	ReleaseCrop.layer,
	CropAvatar.layer,
	UploadAvatar.layer,
	ResetAvatar.layer,
	SaveProfile.layer,
)

/** The page with its Commands; the host provides `HazelRpc`, `ClientData`, `ImageUploads` and `AvatarCropper`. */
export const ProfilePage = ProfilePageNoDeps.pipe(Component.provide(profileLayer))
