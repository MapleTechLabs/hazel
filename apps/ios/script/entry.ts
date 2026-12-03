// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The native app's script (`Hazel/AppRuntime.swift`, `docs/ios-native.md`): the shared `hazel`
 * screens in JavaScriptCore, drawn by HazelUI. Signs in first when the keychain holds no session,
 * then mounts the root. Every route draws its shared page natively (`shared-screens/src/app/screens.ts`).
 */
import { shimmed } from "../effect-ui/live-globals"
import { Renderer } from "@effect/ui"
import { ClientData, HazelRpc, HazelRpcLayer } from "@hazel/client-data"
import type { EmptyHold } from "@hazel/client-data/live-query"
import { KeyValue } from "@hazel/client-data/platform"
import { SignInPage } from "@hazel/shared-screens/auth/pages/sign-in/SignInPage"
import { shareHostOf } from "@hazel/shared-screens/app/screens"
import { PhoneOnboarding } from "@hazel/shared-screens/phone/PhoneOnboarding"
import { userOf } from "@hazel/shared-screens/phone/session"
import { PhoneShell, ShellIntent } from "@hazel/shared-screens/phone/PhoneShell"
import type { CurrentUser } from "@hazel/domain"
import type { OrganizationId, OrganizationMemberId, UserId } from "@hazel/schema"
import { and, eq } from "@tanstack/db"
import { Deferred, Effect, Layer, Option, Schedule, Stream } from "effect"
import type { HttpClient } from "effect/http"
import {
	NativeSessionControls,
	onSessionRejected,
	PlatformJsc,
} from "../../../packages/client-data/src/platform/jsc/index.ts"
import { makeNativeHost } from "../../../packages/ui/src/native/host.ts"
import { type Json, WIRE_VERSION } from "../../../packages/ui/src/native/wire.ts"
import { authFlowsJsc, signOutJsc } from "./auth"
import { installDemo } from "./demo"
import { forgetLastSession, type LastSession, readLastSession, saveLastSession } from "./last-session"
import { mark } from "./marks"
import { makePhoneHost, navigation, onboardingHostLayer } from "./phone-host"
import { pushSignOut, registerSignedIn } from "./push"
import { clearWidget, syncWidget } from "./widget"
import { appShell, serverLabel } from "./shell"
import { hostCancel, hostJoin } from "./voice"

declare const __native: { post: (json: string) => void }
/** Set by the demo bundle (`build:hazel:demo`): the offline fixture in-process (`./demo.ts`). */
declare const __HAZEL_DEMO__: boolean

// A constant at build time: the app's own bundle leaves the fixture out.
if (__HAZEL_DEMO__) installDemo()

const native = makeNativeHost((batch) => __native.post(JSON.stringify(batch)))

/** The sign-in screen until a browser sign-in stores a session. */
const signIn = Effect.gen(function* () {
	const shell = appShell()
	const done = yield* Deferred.make<void>()
	yield* Renderer.mount(
		SignInPage,
		{
			mode: "SignIn",
			redirectUrl: null,
			initialError: null,
			switchHref: "",
			initialServer: {
				label: serverLabel(shell.server),
				isDefault: shell.server.isDefault,
				form: null,
			},
		},
		native.container,
	).pipe(Effect.provide(authFlowsJsc(shell.server, Deferred.succeed(done, undefined).pipe(Effect.asVoid))))
	yield* Deferred.await(done)
	console.log("[hazel] signed in")
}).pipe(Effect.scoped)

interface Membership {
	readonly member: { readonly id: OrganizationMemberId; readonly organizationId: OrganizationId }
	readonly organization: { readonly slug: string | null }
}

/** The install's link-preview worker (Hazel's; another install's arrives with its discovery). */
const LINK_PREVIEW_URL = "https://link-preview.hazel.sh"

/** How long a signed-in account's organizations may take to sync before onboarding shows. */
const NO_ORGANIZATION_AFTER = "10 seconds"

/**
 * Ends the session and starts the script over, at the sign-in screen: the device's push
 * registration first (while the session can still say whose it is), then the session on the API
 * (best effort) and in the keychain.
 */
const signOutAndRestart = Effect.gen(function* () {
	const controls = yield* NativeSessionControls
	yield* forgetLastSession
	yield* pushSignOut
	yield* signOutJsc(appShell().server).pipe(Effect.ignore)
	controls.signOut()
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
 * The user's first organization. While there is none yet, a new account's onboarding shows (an
 * onboarded one's create-workspace form); finishing either reloads the script, and a workspace that
 * syncs meanwhile ends it here.
 */
const firstMembership = (me: CurrentUser.Schema, signOut: Effect.Effect<void>) =>
	Effect.gen(function* () {
		const data = yield* ClientData
		const { organizationMemberCollection, organizationCollection } = data.collections
		const first = data
			.liveQueryStream<Membership, Membership | undefined>(
				(q) =>
					q
						.from({ member: organizationMemberCollection })
						.innerJoin({ organization: organizationCollection }, ({ member, organization }) =>
							eq(organization.id, member.organizationId),
						)
						.where(({ member }) => eq(member.userId, me.id)),
				(rows) => rows[0],
			)
			.pipe(
				Stream.filter((row): row is Membership => row !== undefined),
				Stream.runHead,
				Effect.map(Option.getOrThrow),
			)
		const early = yield* first.pipe(Effect.timeoutOption(NO_ORGANIZATION_AFTER))
		if (Option.isSome(early)) return early.value
		return yield* Effect.scoped(
			Effect.andThen(
				Renderer.mount(
					PhoneOnboarding,
					{
						session: {
							auth: "SignedIn",
							user: userOf(me),
							organization: null,
							member: null,
							orgSlug: null,
						},
						shareHost: shareHostOf(appShell().server.app),
					},
					native.container,
				).pipe(Effect.provide(onboardingHostLayer(signOut))),
				first,
			),
		)
	})

/** The user and their first organization, from the server: a first start, or a sign-in. */
const fromServer = (signOut: Effect.Effect<void>) =>
	Effect.gen(function* () {
		const data = yield* ClientData
		const me = yield* currentUser(signOut)
		mark("user")
		yield* Stream.runDrain(data.syncSession(me.id)).pipe(Effect.forkScoped)
		const membership = yield* firstMembership(me, signOut)
		mark("membership")
		return { me, organizationId: membership.member.organizationId }
	})

/**
 * The phone shell. A cold start of a signed-in user mounts it straight from the local cache, with
 * the user and organization it last mounted with (`./last-session.ts`), and the server confirms the
 * user after: a 401 signs out, another user starts over. Without one it waits on the server.
 */
const root = (signOut: Effect.Effect<void>) =>
	Effect.gen(function* () {
		const data = yield* ClientData
		const remembered = yield* readLastSession
		const start = Option.isSome(remembered) ? remembered.value : yield* fromServer(signOut)
		if (Option.isSome(remembered)) {
			mark("remembered")
			yield* Stream.runDrain(data.syncSession(start.me.id)).pipe(Effect.forkScoped)
		} else {
			// A sign-out begun while the membership synced: no record, no push, no shell.
			if (!(yield* commitSignedIn(start))) return yield* Effect.never
		}
		const host = yield* makePhoneHost(start, signOut)
		// The unread channels sync in the background, so opening one finds its messages in.
		yield* Effect.forkScoped(host.prefetch)
		yield* Effect.forkScoped(syncWidget)
		if (Option.isSome(remembered)) yield* Effect.forkScoped(confirmUser(start, host.setUser, signOut))
		yield* Renderer.mount(
			PhoneShell,
			{
				install: {
					cdnUrl: appShell().server.cdn ?? "",
					linkPreviewUrl: LINK_PREVIEW_URL,
					appOrigin: appShell().server.app,
					apiUrl: appShell().server.api,
					production: true,
					canSeedDemo: false,
				},
			},
			native.container,
		).pipe(Effect.provide(host.layer))
		mark("mounted")
		console.log(`[hazel] root mounted for ${start.me.id}`)
		return yield* Effect.never
	})

/**
 * Remembers `session` and registers push for its user, unless a sign-out has begun: the check and
 * both side effects run in one synchronous step, so no sign-out can start between them (a fiber
 * yields only between effects). Whether it did.
 */
const commitSignedIn = (session: LastSession): Effect.Effect<boolean, never, KeyValue> =>
	Effect.flatMap(Effect.service(KeyValue), (kv) =>
		Effect.sync(() => {
			if (signOutState === "SigningOut") return false
			saveLastSession(kv, session)
			registerSignedIn(session.me.id)
			return true
		}),
	)

/** Resolves once `hold` has settled (the organizations' sources answered). */
const settled = (hold: EmptyHold): Effect.Effect<void> =>
	Effect.callback<void>((resume) => {
		if (hold.isSettled()) return resume(Effect.void)
		const unsubscribe = hold.subscribe(() => {
			if (!hold.isSettled()) return
			unsubscribe()
			resume(Effect.void)
		})
		return Effect.sync(unsubscribe)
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
	setUser: (me: CurrentUser.Schema) => Effect.Effect<void>,
	signOut: Effect.Effect<void>,
) =>
	Effect.gen(function* () {
		const me = yield* currentUser(signOut)
		mark("user")
		const isMember = me.id === start.me.id && (yield* isMemberOf(me.id, start.organizationId))
		if (signOutState === "SigningOut") return
		if (!isMember) {
			yield* forgetLastSession
			appShell().restart()
			return
		}
		if (!(yield* commitSignedIn({ me, organizationId: start.organizationId }))) return
		yield* setUser(me)
	})

const program = Effect.gen(function* () {
	mark("evaluated")
	console.log(`[hazel] shims installed: ${shimmed.join(", ") || "none"}`)
	const controls = yield* NativeSessionControls
	if (!controls.hasCredential()) {
		// A new session may be another user's: never start it from the last one's record.
		yield* forgetLastSession
		yield* clearWidget
		yield* signIn
	}
	const signOut = once(
		signOutAndRestart.pipe(
			Effect.provide(yield* Effect.context<NativeSessionControls | HttpClient.HttpClient | KeyValue>()),
		),
	)
	// The API refused the session (a 401 on the sync token): back to sign-in.
	onSessionRejected(() => Effect.runFork(signOut))
	return yield* root(signOut)
})

program.pipe(
	Effect.provide(
		Layer.mergeAll(
			Layer.mergeAll(ClientData.layer, HazelRpcLayer).pipe(Layer.provideMerge(PlatformJsc)),
			native.layer,
		),
	),
	Effect.scoped,
	Effect.tapCause((cause) => Effect.sync(() => console.error(`[hazel] failed: ${String(cause)}`))),
	Effect.runFork,
)

Object.assign(globalThis, {
	__hazel: {
		version: WIRE_VERSION,
		// Swift's inbound messages: events, and the replies to `Hazel.Host` commands (focus, scrollTo).
		receive: native.receive,
		receiveMany: native.receiveMany,
		fire: (id: number, event: string, payload: string) =>
			// SAFETY: the shell sends `payload` as JSON.stringify of a plain object (`TreeHost`).
			native.fire(id, event, JSON.parse(payload) as Json),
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
		/** The join `joinCall` asked for is dropped: its answered ring was hung up first. */
		cancelJoin: (channelId: string) => {
			console.log(`[hazel] cancel join ${channelId}`)
			hostCancel(channelId)
		},
	},
})
