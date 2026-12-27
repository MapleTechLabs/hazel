/**
 * The shell's Commands: today's root Commands (`git show cd159551c:apps/web/src/app/command.ts`),
 * each the same Effect, as Effect UI Commands. I/O that needs a service is a `Command.Service`.
 */
import { Command, Component } from "@effect/ui"
import { ClientData } from "@hazel/client-data"
import { type AppRequest, appRequestsLayer, leaveForProvider } from "@hazel/shared-screens/app/requests"
import { ChannelId, NotificationId, OrganizationId, UserId } from "@hazel/schema"
import { Duration, Effect, Layer, Schedule, Schema } from "effect"
import { warmSyncObjects } from "~/db/warm"
import { accessToken } from "~/lib/access-token"
import { catchCommon, isRetryableError } from "@hazel/shared-screens/lib/failure-message"
import { Overrides } from "~/lib/keybindings/keymap"
import { readSession, signOut } from "../app/auth"
import { deliverNotifications } from "../app/notification-sinks"
import { settleRememberedUser } from "../app/remembered-user"
import { rememberLastOrganization } from "../data/last-organization"
import { saveKeybindingOverrides } from "../keybindings"
import { saveSoundSettings, SoundSettings } from "../notification-sound"
import { applyBadge, Badge } from "../platform/badge"
import { openProviderPageWith } from "../platform/provider-page"
import { SendHeartbeat, SendPresenceUpdate } from "../platform/presence/update"
import { MarkNotificationRead, MarkOrganizationRead } from "../shell/notifications"
import { HazelAuthClient } from "../auth/client"
import { HazelRpc } from "../rpc"
import type { CurrentUser } from "../session"
import { applyTheme, ResolvedTheme, saveThemePreference, ThemeCustomization, ThemePreference } from "../theme"
import { publish } from "./bus"
import { callChatCommandsLayer } from "@hazel/shared-screens/voice/stage-message"
import { webVoiceCallLayer } from "../voice/call"
import { AppMessage } from "./message"
import { navigatorWeb } from "./navigator"
import { clientData } from "~/db/client"

/** How long the app waits before asking again after the API did not answer. */
export const RETRY_DELAY = Duration.seconds(10)

const silent = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	effect.pipe(Effect.ignore, Effect.as(Component.noop))

export const ApplyTheme = Command.make(
	"ApplyTheme",
	{ args: { resolved: ResolvedTheme, customization: ThemeCustomization } },
	({ resolved, customization }) => silent(applyTheme(resolved, customization)),
)

/** The favicon's red dot, or the desktop icon's mention count (`platform/badge.ts`). */
export const ApplyBadge = Command.make("ApplyBadge", { args: { badge: Badge } }, ({ badge }) =>
	Effect.map(applyBadge(badge), (applied) => AppMessage.BadgeFinished({ applied })),
)

export const SaveThemePreference = Command.make(
	"SaveThemePreference",
	{ args: { preference: ThemePreference } },
	({ preference }) =>
		saveThemePreference(preference).pipe(
			Effect.as(Component.noop),
			Effect.catchTag("StorageWriteError", () =>
				Effect.succeed(AppMessage.FailedSaveThemePreference()),
			),
		),
)

export const SaveSoundSettings = Command.make(
	"SaveSoundSettings",
	{ args: { settings: SoundSettings } },
	({ settings }) =>
		saveSoundSettings(settings).pipe(
			Effect.as(Component.noop),
			Effect.catchTag("StorageWriteError", () => Effect.succeed(AppMessage.FailedSaveSoundSettings())),
		),
)

export const SaveKeybindings = Command.make(
	"SaveKeybindings",
	{ args: { overrides: Overrides } },
	({ overrides }) =>
		saveKeybindingOverrides(overrides).pipe(
			Effect.as(Component.noop),
			Effect.catchTag("StorageWriteError", () => Effect.succeed(AppMessage.FailedSaveKeybindings())),
		),
)

/** The organization the user opened, for the next app start (`RootPage`). */
export const RememberLastOrganization = Command.make(
	"RememberLastOrganization",
	{ args: { organizationId: OrganizationId } },
	({ organizationId }) => silent(rememberLastOrganization(organizationId)),
)

/** `notificationOrchestrator.enqueue(events)`; it skips what it has already processed. */
export const DeliverNotifications = Command.make(
	"DeliverNotifications",
	{ args: { ids: Schema.Array(NotificationId) } },
	({ ids }) => silent(deliverNotifications(ids)),
)

/** A full page load: every query, sync and token starts over. */
export const Reload = Command.make("Reload", { args: {} }, () =>
	silent(Effect.sync(() => window.location.reload())),
)

/** A full page load of `href`, as after sign-out so every cache starts over. */
export const LoadExternal = Command.make("LoadExternal", { args: { href: Schema.String } }, ({ href }) =>
	silent(Effect.sync(() => window.location.assign(href))),
)

/** Another site, in a new tab, so the app (and any unsaved form) stays where it is. */
export const OpenExternal = Command.make("OpenExternal", { args: { href: Schema.String } }, ({ href }) =>
	silent(Effect.sync(() => void window.open(href, "_blank", "noopener"))),
)

/**
 * Exchanges the sync token at boot, beside the session check, so the sync sockets need not wait
 * for it once `user.me` answers. A refused exchange is reported by the exchange itself.
 */
export const WarmAccessToken = Command.make("WarmAccessToken", { args: {} }, () => silent(accessToken.read))

/** Wakes the objects this load opens, where `index.html` has not (`core/db/warm.ts`). */
export const WarmSyncObjects = Command.make(
	"WarmSyncObjects",
	{ args: { userId: Schema.NullOr(UserId), channelId: Schema.NullOr(ChannelId) } },
	({ userId, channelId }) => silent(warmSyncObjects(userId, channelId)),
)

const checkSession = readSession.pipe(
	Effect.map((auth) => AppMessage.ChangedAuth({ auth })),
	Effect.catchTag("SessionCheckError", ({ reason }) =>
		Effect.succeed(AppMessage.FailedCheckSession({ reason })),
	),
	catchCommon((reason) => AppMessage.FailedCheckSession({ reason })),
)

/** Whether the API has a session for this browser; `delayed`, after the pause the retries wait. */
export class CheckSession extends Command.Service<CheckSession>()("shell/CheckSession", {
	args: { delayed: Schema.Boolean },
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelAuthClient),
			(client) =>
				({ delayed }) =>
					(delayed
						? Effect.sleep(RETRY_DELAY).pipe(Effect.andThen(checkSession))
						: checkSession
					).pipe(Effect.provideService(HazelAuthClient, client)),
		),
	)
}

export class SignOut extends Command.Service<SignOut>()("shell/SignOut", {
	args: {},
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelAuthClient),
			(client) => () =>
				signOut.pipe(
					Effect.as(AppMessage.SucceededSignOut()),
					Effect.catchTag("SignOutError", ({ reason }) =>
						Effect.succeed(AppMessage.FailedSignOut({ reason })),
					),
					catchCommon((reason) => AppMessage.FailedSignOut({ reason })),
					Effect.provideService(HazelAuthClient, client),
				),
		),
	)
}

/** A momentary `user.me` failure is retried in place before it is reported. */
const retryBlip = Schedule.exponential("500 millis").pipe(Schedule.jittered)

const fetchCurrentUser = Effect.gen(function* () {
	const client = yield* HazelRpc
	const user = yield* client("user.me", undefined).pipe(
		Effect.retry({ schedule: retryBlip, times: 2, while: isRetryableError }),
	)
	const current: CurrentUser = {
		id: user.id,
		firstName: user.firstName ?? "",
		lastName: user.lastName ?? "",
		email: user.email,
		avatarUrl: user.avatarUrl ?? null,
		isOnboarded: user.isOnboarded,
	}
	// The next load starts as this user; one that started as someone else starts over.
	yield* settleRememberedUser(current)
	return AppMessage.SucceededFetchCurrentUser({ user: current })
}).pipe(catchCommon((reason) => AppMessage.FailedFetchCurrentUser({ reason })))

/** `user.me`; `delayed`, after the pause the retries wait. */
export class FetchCurrentUser extends Command.Service<FetchCurrentUser>()("shell/FetchCurrentUser", {
	args: { delayed: Schema.Boolean },
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(rpc) =>
				({ delayed }) =>
					(delayed
						? Effect.sleep(RETRY_DELAY).pipe(Effect.andThen(fetchCurrentUser))
						: fetchCurrentUser
					).pipe(Effect.provideService(HazelRpc, rpc)),
		),
	)
}

const CREATE_DM_TIMEOUT = Duration.seconds(20)

/** `channel.createDm` for a single DM with `userId`. */
export class CreateDm extends Command.Service<CreateDm>()("shell/CreateDm", {
	args: { organizationId: OrganizationId, orgSlug: Schema.String, userId: UserId, name: Schema.String },
	success: AppMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(HazelRpc),
			(rpc) =>
				({ organizationId, orgSlug, userId, name }) =>
					rpc("channel.createDm", {
						organizationId,
						participantIds: [userId],
						type: "single",
					}).pipe(
						// The loading toast and one-at-a-time guard wait on this: a hung request must end.
						Effect.timeout(CREATE_DM_TIMEOUT),
						Effect.map((result) =>
							AppMessage.SucceededCreateDm({
								organizationId,
								orgSlug,
								userId,
								channelId: result.data.id,
								name,
							}),
						),
						Effect.catchTags({
							DmChannelAlreadyExistsError: () =>
								Effect.succeed(
									AppMessage.FailedCreateDm({
										organizationId,
										userId,
										reason: "AlreadyExists",
									}),
								),
							// Only single DMs with one member are asked for; a rejected shape is a bug here.
							InvalidChannelRequestError: () =>
								Effect.succeed(
									AppMessage.FailedCreateDm({
										organizationId,
										userId,
										reason: "Unexpected",
									}),
								),
						}),
						catchCommon((reason) =>
							AppMessage.FailedCreateDm({ organizationId, userId, reason }),
						),
					),
		),
	)
}

const sendToShell = (request: AppRequest) => publish({ _tag: "AppRequest", request })

/** Native pages' requests, each sent on the bus to the shell's `ReceivedAppRequest`. */
export const appRequests = appRequestsLayer(sendToShell, openProviderPageWith(leaveForProvider(sendToShell)))

/**
 * The Layers the shell's own Commands and native pages need, on the app's RPC and auth clients.
 * Apart from the call's, so a test runs the real shell on a scripted call (`shell-voice.browser.test.ts`).
 */
export const shellCommandsLayer = Layer.mergeAll(
	CheckSession.layer,
	SignOut.layer,
	FetchCurrentUser.layer,
	CreateDm.layer,
	MarkNotificationRead.layer,
	MarkOrganizationRead.layer,
	SendPresenceUpdate.layer,
	SendHeartbeat.layer,
	appRequests,
)

/**
 * Everything the root provides: the shell's, and the voice call's, which wraps the shell (`app.ts`)
 * and so takes its Layers from the root like the shell.
 */
/**
 * The call's chat's Commands (`@hazel/shared-screens/voice/stage-message.ts`). The root provides no `ClientData` or
 * `Navigator` (each page gets its own), so they take the app's one instance and the Router's here;
 * without them the whole app fails to start.
 */
export const callChatLayer = callChatCommandsLayer.pipe(
	Layer.provide(Layer.mergeAll(Layer.succeed(ClientData, clientData), navigatorWeb)),
)

export const commandsLayer = Layer.mergeAll(shellCommandsLayer, webVoiceCallLayer, callChatLayer)
