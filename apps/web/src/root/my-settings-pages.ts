// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * My settings' Profile, Agents, Keybinds and Linked accounts (PS7) with the browser's Layers: the
 * app's one `ClientData`, the API client, the clipboard, the image uploads and the avatar cropper,
 * and the web drawing of their extensions (`ImageCrop`, `ShortcutRecorder`). Loaded as their own
 * chunk (`native-pages.ts` imports it lazily).
 */
import { Component } from "@effect/ui"
import { ClientData, HazelApiClientLayer } from "@hazel/client-data"
import { HttpClientWeb, UiServicesWeb } from "@hazel/client-data/web"
import { AgentsPage } from "@hazel/shared-screens/my-settings/pages/agents/AgentsPage"
import { KeybindsPage } from "@hazel/shared-screens/my-settings/pages/keybinds/KeybindsPage"
import { LinkedAccountsPage } from "@hazel/shared-screens/my-settings/pages/linked-accounts/LinkedAccountsPage"
import { ProfilePage } from "@hazel/shared-screens/my-settings/pages/profile/ProfilePage"
import { Layer } from "effect"
import { clientData } from "~/db/client"
import { ClientDataConfigWeb, SessionWeb } from "~/db/platform"
import "../my-settings/image-crop-extension"
import "../my-settings/shortcut-recorder-extension"
import { avatarCropperLayer, imageUploadsLayer } from "./image-uploads"

/** The shared API client on the web's fetch, server and session (the cookie, or the desktop app's bearer). */
const apiClientWeb = HazelApiClientLayer.pipe(
	Layer.provide(Layer.mergeAll(HttpClientWeb, ClientDataConfigWeb, SessionWeb)),
)

const layer = Layer.mergeAll(
	Layer.succeed(ClientData, clientData),
	apiClientWeb,
	UiServicesWeb,
	imageUploadsLayer,
	avatarCropperLayer,
)

export const MySettingsProfile = Component.provide(ProfilePage, layer)
export const MySettingsAgents = Component.provide(AgentsPage, layer)
export const MySettingsKeybinds = KeybindsPage
export const MySettingsLinkedAccounts = Component.provide(LinkedAccountsPage, layer)
