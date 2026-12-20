/**
 * The web app's Tessera web extensions, composed into `WebHost.layer({ extensions: appWebExtensions })`
 * instead of mutating module globals on import.
 */
import type { WebExtensionBinding } from "@hazel/ui/web/extensions"
import { htmlRenderExtension } from "../chat/html-render-extension"
import { imageCropExtension } from "../my-settings/image-crop-extension"
import { shortcutRecorderExtension } from "../my-settings/shortcut-recorder-extension"
import { themePreviewExtension } from "../my-settings/theme-preview-extension"
import { timezoneCitiesExtension, timezoneGlobeExtension } from "../onboarding/timezone-extension"
import { callVideoExtension } from "../voice/video-extension"

export const appWebExtensions: ReadonlyArray<WebExtensionBinding> = [
	htmlRenderExtension,
	imageCropExtension,
	shortcutRecorderExtension,
	themePreviewExtension,
	timezoneGlobeExtension,
	timezoneCitiesExtension,
	callVideoExtension,
]
