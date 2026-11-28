// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * What my settings ask of the platform the app runs in: the desktop app's launch at login and
 * version, the notification previews, and the avatar cropper. The web app implements them over
 * Tauri, its sound manager and a canvas (`web-foldkit/src/my-settings/platform.ts`,
 * `root/image-uploads.ts`); a platform without them leaves them out.
 */
import { UiSchema } from "@effect/ui"
import { Context, type Effect, Schema } from "effect"
import type { PickedImage } from "../settings/shared/upload"
import type { CropRect } from "./pages/profile/crop"

/** Why an update install did not finish (today's `platform/updates.ts`). */
export const InstallFailure = Schema.Literals([
	"NoUpdate",
	"DownloadFailed",
	"InstallFailed",
	"RestartUnavailable",
	"RestartFailed",
])
export type InstallFailure = typeof InstallFailure.Type

/** The desktop app's update check and install, as the app holds it. */
export const DesktopUpdate = UiSchema.TaggedEnum({
	Idle: {},
	Checking: {},
	Available: { version: Schema.String, body: Schema.NullOr(Schema.String) },
	UpToDate: { checkedAtMs: Schema.Finite },
	CheckFailed: {},
	Downloading: { downloadedBytes: Schema.Finite, totalBytes: Schema.NullOr(Schema.Finite) },
	Installing: {},
	Restarting: {},
	InstallFailed: { reason: InstallFailure },
})
export type DesktopUpdate = typeof DesktopUpdate.Type

/** A desktop plugin call (autostart, the app's version) rejected. */
export class DesktopPluginError extends Schema.TaggedError<
	DesktopPluginError,
	{ readonly brand: unique symbol }
>()("DesktopPluginError", {
	cause: Schema.Defect(),
}) {}

export class DesktopApp extends Context.Service<
	DesktopApp,
	{
		readonly isAutostartEnabled: Effect.Effect<boolean, DesktopPluginError>
		readonly setAutostart: (isEnabled: boolean) => Effect.Effect<void, DesktopPluginError>
		/** The installed version, `null` when the app does not say. */
		readonly version: Effect.Effect<string | null, DesktopPluginError>
	}
>()("hazel/my-settings/DesktopApp") {}

/** A sound or notification preview threw (audio playback, the notification plugin). */
export class PreviewError extends Schema.TaggedError<PreviewError, { readonly brand: unique symbol }>()(
	"PreviewError",
	{
		cause: Schema.Defect(),
	},
) {}

export class NotificationPreviews extends Context.Service<
	NotificationPreviews,
	{
		/** Plays the chosen sound once; best effort. */
		readonly testSound: Effect.Effect<void, PreviewError>
		/** Shows a test notification; false where the app has no notifications or permission. */
		readonly testNotification: Effect.Effect<boolean, PreviewError>
	}
>()("hazel/my-settings/NotificationPreviews") {}

/** A picked image opened for cropping: where it shows, and its natural size. */
export const CropSource = Schema.Struct({ src: Schema.String, width: Schema.Finite, height: Schema.Finite })
export type CropSource = typeof CropSource.Type

/** The image would not open, or the canvas could not crop or encode it. */
export class CropFailedError extends Schema.TaggedError<CropFailedError, { readonly brand: unique symbol }>()(
	"CropFailedError",
	{ reason: Schema.Literals(["LoadFailed", "NoCanvasContext", "EncodeFailed", "Unsupported"]) },
) {}

/**
 * The avatar cropper, beside the platform's `ImageUploads` (the same picked-image handles): `open`
 * shows a picked image, `crop` makes the 512px square a new picked image (which `upload` stores; the
 * original is let go), `release` lets go of an opened image and its original.
 */
export class AvatarCropper extends Context.Service<
	AvatarCropper,
	{
		readonly open: (image: PickedImage) => Effect.Effect<CropSource, CropFailedError>
		readonly crop: (
			image: PickedImage,
			source: CropSource,
			rect: CropRect,
		) => Effect.Effect<PickedImage, CropFailedError>
		readonly release: (image: PickedImage, source: CropSource) => Effect.Effect<void>
	}
>()("hazel/my-settings/AvatarCropper") {}
