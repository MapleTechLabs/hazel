/**
 * The native app's script (`Hazel/AppRuntime.swift`, `docs/ios-native.md`): the shared `hazel`
 * screens in JavaScriptCore, drawn by HazelUI. Mounts the one phone shell, signed in or not: the
 * shared gate (`shared-screens/src/app/gate.ts`) stands it on sign-in or onboarding until there is a
 * workspace. Every route draws its shared page natively (`shared-screens/src/app/screens.ts`).
 */
import { shimmed } from "./globals"
import { Renderer } from "@effect/ui"
import { ClientData, HazelRpc, HazelRpcLayer } from "@hazel/client-data"
import { KeyValue } from "@hazel/client-data/platform"
import { makeCurrentSession, settled } from "@hazel/shared-screens/app/current-session"
import { prefetchChannels } from "@hazel/shared-screens/phone/prefetch"
import { PhoneShell, ShellIntent } from "@hazel/shared-screens/phone/PhoneShell"
import type { CurrentUser } from "@hazel/domain"
import type { OrganizationId, OrganizationMemberId, UserId } from "@hazel/schema"
import { and, eq } from "@tanstack/db"
import { Effect, Layer, Option, Ref, Schedule, Stream } from "effect"
import * as KeyValueStore from "effect/persistence/KeyValueStore"
import type { HttpClient } from "effect/http"
import {
	NativeSessionControls,
	onSessionRejected,
	PlatformJsc,
} from "../../../packages/client-data/src/platform/jsc/index.ts"
import { CallVideo } from "../../shared-screens/src/voice/video"
import { HtmlRender } from "../../../packages/ui/src/extensions/HtmlRender"
import { GifPicker } from "../../../packages/ui/src/extensions/GifPicker"
import {
	NativeHost,
	nativeHostLayer,
	NativeTransport,
	profileFrom,
} from "../../../packages/ui/src/native/host.ts"
import { type Json, WIRE_VERSION } from "../../../packages/ui/src/native/wire.ts"
import { signOutJsc } from "./auth"
import { installDemo } from "./demo"
import { forgetPaletteRecents } from "./palette"
import { forgetLastSession, type LastSession, readLastSession, saveLastSession } from "./last-session"
import { mark } from "./marks"
import { makePhoneHost, navigation, signedOutSession } from "./phone-host"
import { pushSignOut, registerSignedIn } from "./push"
import { clearWidget, syncWidget } from "./widget"
import { appShell, serverLabel } from "./shell"
import { hostJoin, hostLeave } from "./voice"

declare const __native: {
	providers: Readonly<Record<string, readonly string[]>>
	features: readonly string[]
	post: (json: string) => void
}
/** Set by the demo bundle (`build:hazel:demo`): the offline fixture in-process (`./demo.ts`). */
declare const __HAZEL_DEMO__: boolean

// A constant at build time: the app's own bundle leaves the fixture out.
if (__HAZEL_DEMO__) installDemo()

// These are the system controls the bundled HazelUI implements. Other adaptive requests keep their skin.
const extensions = [HtmlRender, GifPicker, CallVideo]
const nativeLayer = nativeHostLayer({
	profile: profileFrom(__native.features ?? []),
	extensions,
	installedExtensions: { platform: "ios", providers: __native.providers },
	systemControls: ["navigation", "screen", "tabBar", "toggle", "sheet"],
}).pipe(Layer.provide(NativeTransport.make((batch) => __native.post(JSON.stringify(batch)))))

/** The install the app runs against (fixed for a run: another install restarts the script). */
const installOf = () => {
	const { server } = appShell()
	return {
		cdnUrl: server.cdn ?? "",
		linkPreviewUrl: LINK_PREVIEW_URL,
		appOrigin: server.app,
		apiUrl: server.api,
		production: true,
		canSeedDemo: false,
		server: { label: serverLabel(server), isDefault: server.isDefault },
		browser: false,
	}
}

/** The link-preview worker (Hazel's; another install's arrives with its discovery). */
const LINK_PREVIEW_URL = "https://link-preview.hazel.sh"

/** The one shell, on `host`: signed in or not, the gate (`app/gate`) decides what it shows. */
const mountShell = (host: Effect.Success<ReturnType<typeof makePhoneHost>>) =>
	Effect.gen(function* () {
		const native = yield* NativeHost
		return yield* Renderer.mount(
			PhoneShell,
			{ install: installOf(), systemRings: appShell().voice?.systemRings ?? false },
			native.container,
		).pipe(Effect.provide(host))
	})

/** What this phone kept of the signed-in user: the session record and the palette's recents. */
const forgetSession = Effect.andThen(forgetLastSession, forgetPaletteRecents)

/**
 * Ends the session and starts the script over, at the sign-in screen: the device's push
 * registration first (while the session can still say whose it is), then the session on the API
 * (best effort) and in the keychain.
 */
const signOutAndRestart = Effect.gen(function* () {
	const controls = yield* NativeSessionControls
	yield* forgetSession
	yield* pushSignOut
	yield* signOutJsc(appShell().server).pipe(Effect.ignore)
	yield* controls.signOut
	appShell().restart()
})

/**
 * Whether this run of the script is signing out. A sign-out ends the run (`restart`), so it is never
 * reset: the settings' sign-out, a 401 on `user.me` and a refused sync token can all ask at once,
 * and only the first does it.
 */
type SignOutState = "SignedIn" | "SigningOut"
let signOutState: SignOutState = "SignedIn"

const once = (signOut: Effect.Effect<void>): Effect.Effect<void> =>
	Effect.suspend(() => {
		if (signOutState === "SigningOut") return Effect.void
		signOutState = "SigningOut"
		return signOut
	})

/** The signed-in user, retried while offline; a session the API refuses signs out. */
const currentUser = (signOut: Effect.Effect<void>) =>
	Effect.flatMap(Effect.service(HazelRpc), (rpc) =>
		rpc("user.me", undefined).pipe(
			Effect.retry({
				schedule: Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("30 seconds")]),
				while: (error) => error._tag !== "UnauthorizedError",
			}),
			Effect.catchTag("UnauthorizedError", () => Effect.andThen(signOut, Effect.never)),
		),
	)

/**
 * Registers push for `userId`, unless a sign-out has begun: the check and the registration run in
 * one synchronous step, so no sign-out can start between them (a fiber yields only between
 * effects). Whether it did.
 */
const registerUnlessSigningOut = (userId: UserId): Effect.Effect<boolean> =>
	Effect.sync(() => {
		if (signOutState === "SigningOut") return false
		registerSignedIn(userId)
		return true
	})

/**
 * Remembers the session's user and `organizationId` for the next cold start, unless a sign-out has
 * begun (it forgot the record); as `registerUnlessSigningOut`, in one synchronous step.
 */
const rememberUnlessSigningOut = (me: Ref.Ref<CurrentUser.Schema>, organizationId: OrganizationId) =>
	Effect.flatMap(Effect.service(KeyValue), (kv) =>
		Effect.sync(() => {
			if (signOutState === "SigningOut") return
			saveLastSession(kv, { me: Ref.getUnsafe(me), organizationId })
		}),
	)

/**
 * The signed-in shell. A cold start of a signed-in user mounts it straight from the local cache, with
 * the user and organization it last mounted with (`./last-session.ts`), and the server confirms the
 * user after: a 401 signs out, another user starts over. Without one it waits on `user.me`, and the
 * session takes the user's first organization once it syncs; with none, the gate onboards them.
 */
const root = (signOut: Effect.Effect<void>) =>
	Effect.gen(function* () {
		const data = yield* ClientData
		const remembered = yield* readLastSession
		const me = Option.isSome(remembered) ? remembered.value.me : yield* currentUser(signOut)
		mark(Option.isSome(remembered) ? "remembered" : "user")
		// A sign-out begun while `user.me` ran: no push, no record, no shell.
		if (Option.isNone(remembered) && !(yield* registerUnlessSigningOut(me.id))) return yield* Effect.never
		yield* Stream.runDrain(data.syncSession(me.id)).pipe(Effect.forkScoped)
		const user = yield* Ref.make(me)
		const session = yield* makeCurrentSession(
			me,
			Option.isSome(remembered) ? remembered.value.organizationId : null,
		)
		const host = yield* makePhoneHost({ ...session, userId: me.id }, signOut)
		// Each organization the session settles in is where the next cold start opens; its likely-next
		// channels keep syncing in the background, so opening one finds its messages in.
		// The organization the record names: a later confirmation must not put back the one it
		// started with over a switch made meanwhile.
		const lastOrganization = yield* Ref.make(
			Option.isSome(remembered) ? remembered.value.organizationId : null,
		)
		yield* Effect.forkScoped(
			Stream.runForEach(session.organizations, (organizationId) =>
				Ref.set(lastOrganization, organizationId).pipe(
					Effect.andThen(rememberUnlessSigningOut(user, organizationId)),
				),
			),
		)
		yield* Effect.forkScoped(
			session.organizations.pipe(
				Stream.switchMap((organizationId) => prefetchChannels(organizationId, me.id)),
				Stream.runDrain,
			),
		)
		yield* Effect.forkScoped(syncWidget)
		if (Option.isSome(remembered))
			yield* Effect.forkScoped(
				confirmUser(remembered.value, user, lastOrganization, session.setUser, signOut),
			)
		yield* mountShell(host)
		mark("mounted")
		console.log(`[hazel] root mounted for ${me.id}`)
		return yield* Effect.never
	})

/**
 * Whether `userId` is still a member of `organizationId`, read only once the organizations' sources
 * have answered: before that a cached row may be one the server has since removed.
 */
const isMemberOf = (userId: UserId, organizationId: OrganizationId) =>
	Effect.gen(function* () {
		const data = yield* ClientData
		yield* settled(data.orgSourcesSettled)
		const { organizationMemberCollection } = data.collections
		const first = yield* data
			.liveQueryStream<{ readonly id: OrganizationMemberId }, boolean>(
				(q) =>
					q
						.from({ member: organizationMemberCollection })
						.where(({ member }) =>
							and(eq(member.userId, userId), eq(member.organizationId, organizationId)),
						)
						.select(({ member }) => ({ id: member.id })),
				(rows) => rows.length > 0,
			)
			.pipe(Stream.runHead)
		return Option.getOrElse(first, () => false)
	})

/**
 * The remembered user and organization, confirmed by the server: the fresh profile goes into the
 * session and the record. A session the API refuses signs out (`currentUser`); a different user,
 * or an organization the user is no longer in, starts over (the first start's path then picks).
 * Nothing is written once a sign-out has begun: it forgot the record and is unregistering push.
 */
const confirmUser = (
	start: LastSession,
	user: Ref.Ref<CurrentUser.Schema>,
	lastOrganization: Ref.Ref<OrganizationId | null>,
	setUser: (me: CurrentUser.Schema) => Effect.Effect<void>,
	signOut: Effect.Effect<void>,
) =>
	Effect.gen(function* () {
		const me = yield* currentUser(signOut)
		mark("user")
		const isMember = me.id === start.me.id && (yield* isMemberOf(me.id, start.organizationId))
		if (signOutState === "SigningOut") return
		if (!isMember) {
			yield* forgetSession
			appShell().restart()
			return
		}
		if (!(yield* registerUnlessSigningOut(me.id))) return
		yield* Ref.set(user, me)
		yield* rememberUnlessSigningOut(user, (yield* Ref.get(lastOrganization)) ?? start.organizationId)
		yield* setUser(me)
	})

const program = Effect.gen(function* () {
	const native = yield* NativeHost
	Object.assign(globalThis, {
		__hazel: {
			version: WIRE_VERSION,
			// Swift's inbound messages: events, and the replies to `Tessera.Host` commands (focus, scrollTo).
			receive: (json: string) => {
				Effect.runSync(
					native
						.receive(json)
						.pipe(
							Effect.catch((error) =>
								Effect.sync(() => console.error(`[hazel] wire: ${error.message}`)),
							),
						),
				)
			},
			receiveMany: (json: string) => {
				Effect.runSync(
					native
						.receiveMany(json)
						.pipe(
							Effect.catch((error) =>
								Effect.sync(() => console.error(`[hazel] wire: ${error.message}`)),
							),
						),
				)
			},
			fire: (id: number, event: string, payload: string) =>
				// SAFETY: the shell sends `payload` as JSON.stringify of a plain object (`TreeHost`).
				Effect.runSync(native.fire(id, event, JSON.parse(payload) as Json)),
			/** An in-app path from the host: a tapped link, a push, a deep link. */
			openPath: (path: string) => {
				console.log(`[hazel] open ${path}`)
				navigation.intend(ShellIntent.Open({ href: path }))
			},
			/** A call the host asks to join: one tapped in the phone's Recents (CallKit). */
			joinCall: (channelId: string, name: string) => {
				console.log(`[hazel] join call ${channelId}`)
				hostJoin(channelId, name)
			},
			/**
			 * The call in `channelId` was hung up in the system's call screen (or its answered ring was,
			 * before the join finished): the app's call leaves it.
			 */
			leaveCall: (channelId: string) => {
				console.log(`[hazel] leave call ${channelId}`)
				hostLeave(channelId)
			},
		},
	})
	mark("evaluated")
	console.log(`[hazel] shims installed: ${shimmed.join(", ") || "none"}`)
	const controls = yield* NativeSessionControls
	const signOut = once(
		signOutAndRestart.pipe(
			Effect.provide(yield* Effect.context<NativeSessionControls | HttpClient.HttpClient | KeyValue>()),
		),
	)
	if (!controls.hasCredential()) {
		// A new session may be another user's: never start it from the last one's record.
		yield* forgetSession
		yield* clearWidget
		// The shell on the sign-in page (`app/gate`); signing in starts the script over, signed in.
		yield* mountShell(yield* makePhoneHost(signedOutSession, signOut))
		console.log("[hazel] signed out")
		return yield* Effect.never
	}
	// The API refused the session (a 401 on the sync token): back to sign-in.
	onSessionRejected(() => Effect.runFork(signOut))
	return yield* root(signOut)
})

program.pipe(
	Effect.provide(
		Layer.mergeAll(
			Layer.mergeAll(ClientData.layer, HazelRpcLayer).pipe(Layer.provideMerge(PlatformJsc)),
			nativeLayer,
			// The pages' session-long store (onboarding's answers): the app's memory, which an OAuth
			// round trip never reloads here.
			KeyValueStore.layerMemory,
		),
	),
	Effect.scoped,
	Effect.tapCause((cause) => Effect.sync(() => console.error(`[hazel] failed: ${String(cause)}`))),
	Effect.runFork,
)
