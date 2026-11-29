// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `/onboarding`: the flow beside the brand panel, a `stepper` over the step. It waits for the user's
 * first membership (creator or invited flow) and the browser's time zone, starts on the URL's
 * `?step=` when it belongs to the flow, and keeps the URL on the step shown. A creator with no
 * workspace makes it in the flow (the `workspace` step): the flow carries it from the moment it is
 * made, before its membership has synced, and the step starts from the company at the user's email
 * domain when the server knows one (`SuggestWorkspace`). Steps come from `steps/registry.ts`. The answers given so
 * far are kept while the import step leaves for a provider's OAuth (`answers.ts`), and read back
 * when the flow opens on that step.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { type ClientData, HazelRpc } from "@hazel/client-data"
import { WorkspaceSuggestion } from "@hazel/domain/rpc"
import { OrganizationId, UserId } from "@hazel/schema"
import { BrandPanel } from "@hazel/ui/extensions/BrandPanel"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { eq } from "@tanstack/db"
import { Effect, Layer, Schema, Stream } from "effect"
import { withData } from "../../../app/live"
import { Navigate, ThemePreference } from "../../../app/requests"
import { Session } from "../../../app/session"
import { CreatedWorkspace } from "../../../org/components/CreateWorkspace"
import { chatMigrationBackendLayer } from "../../../settings/chat-sync/backend-live"
import { OnboardingAnswers, onboardingAnswersLayer } from "../../answers"
import {
	Direction,
	directionOf,
	emptyData,
	Flow,
	Membership,
	nextStep,
	OnboardingData,
	onboardingHref,
	previousStep,
	progressOf,
	flowKindOf,
	stepCountOf,
	Step,
	stepFromUrl,
} from "../../domain/OnboardingFlow"
import { DataPatch, type StepInput } from "../../steps/OnboardingStep"
import { onboardingSteps } from "../../steps/registry"

export const OnboardingProps = Schema.Struct({
	session: Session,
	/** The route's `?step=`: where the flow starts, and where a step the host draws moved it. */
	urlStep: Schema.NullOr(Schema.String),
	/** The route's `?orgId=`, kept in every step's URL. */
	orgId: Schema.NullOr(OrganizationId),
	/** The app's theme, which the theme step previews its picks on. */
	theme: ThemePreference,
	/** The app's clock (the time zone step). */
	nowMs: Schema.Finite,
	/** The host a workspace's URL is shown under (`hazel.sh`). */
	shareHost: Schema.String,
})
export type OnboardingProps = typeof OnboardingProps.Type

/**
 * `Starting`: waiting for the browser time zone and the membership query, both needed to pick the
 * flow. `Leaving`: an onboarded user who landed here is on the way to `/`.
 */
export const OnboardingPhase = UiSchema.TaggedEnum({
	Starting: {
		/** `undefined` until the membership query answered (`null`: no membership). */
		membership: Schema.optionalKey(Schema.NullOr(Membership)),
		browserTimezone: Schema.NullOr(Schema.String),
	},
	Leaving: {},
	Running: {
		flow: Flow,
		step: Step,
		direction: Direction,
		data: OnboardingData,
	},
})
export type OnboardingPhase = typeof OnboardingPhase.Type
type Running = Extract<OnboardingPhase, { readonly _tag: "Running" }>

export const OnboardingModel = Schema.Struct({
	phase: OnboardingPhase,
	/** Answers kept across the import step's OAuth, read back before the flow starts. */
	restored: Schema.NullOr(OnboardingData),
	/** The company at the user's email domain, once looked up; `null`: none, or not known yet. */
	suggestion: Schema.NullOr(WorkspaceSuggestion),
})
export type OnboardingModel = typeof OnboardingModel.Type

export const OnboardingMessage = UiSchema.TaggedEnum({
	CompletedReadBrowserTimezone: { browserTimezone: Schema.String },
	UpdatedMembership: { membership: Schema.NullOr(Membership) },
	ChangedUrlStep: { step: Schema.NullOr(Schema.String) },
	FoundOnboardedUser: {},
	ContinuedStep: { patch: DataPatch },
	RequestedBackStep: {},
	SuggestedWorkspace: { suggestion: Schema.NullOr(WorkspaceSuggestion) },
	/** The `workspace` step made the user's workspace: the flow moves on with it. */
	CreatedWorkspace: { workspace: CreatedWorkspace },
	/** The answers kept across the import step's OAuth (`null`: none kept). */
	RestoredAnswers: { data: Schema.NullOr(OnboardingData) },
})
export type OnboardingMessage = typeof OnboardingMessage.Type

/** `Intl`'s time zone, read once as the flow starts. */
export class ReadBrowserTimezone extends Command.Service<ReadBrowserTimezone>()(
	"hazel/onboarding/ReadBrowserTimezone",
	{ args: {}, success: OnboardingMessage },
) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.sync(() =>
				OnboardingMessage.CompletedReadBrowserTimezone({
					browserTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
				}),
			),
		),
	)
}

/**
 * The company at the user's email domain (`organization.suggestion`), to start the workspace step
 * from. It can take a while for a domain the server has not seen, so it is asked as the flow starts.
 */
export class SuggestWorkspace extends Command.Service<SuggestWorkspace>()(
	"hazel/onboarding/SuggestWorkspace",
	{ args: {}, success: OnboardingMessage },
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return () =>
				rpc("organization.suggestion", undefined).pipe(
					Effect.map((suggestion) => OnboardingMessage.SuggestedWorkspace({ suggestion })),
					// BOUNDARY: a suggestion is a convenience; any failure reads as none.
					Effect.catchCause(() =>
						Effect.succeed(OnboardingMessage.SuggestedWorkspace({ suggestion: null })),
					),
				)
		}),
	)
}

/** The answers given so far, read back on the import step's return from OAuth. */
export class ReadOnboardingAnswers extends Command.Service<ReadOnboardingAnswers>()(
	"hazel/onboarding/ReadOnboardingAnswers",
	{ args: {}, success: OnboardingMessage },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(OnboardingAnswers),
			(answers) => () =>
				Effect.map(answers.read, (data) => OnboardingMessage.RestoredAnswers({ data })),
		),
	)
}

/** Keeps the answers while the import step may leave for a provider's OAuth. */
export class StoreOnboardingAnswers extends Command.Service<StoreOnboardingAnswers>()(
	"hazel/onboarding/StoreOnboardingAnswers",
	{ args: { data: OnboardingData }, success: Component.Noop },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(OnboardingAnswers),
			(answers) =>
				({ data }) =>
					answers.store(data).pipe(Effect.as(Component.noop)),
		),
	)
}

interface MembershipRow {
	readonly member: { readonly id: NonNullable<Membership["memberId"]>; readonly role: string }
	readonly org: {
		readonly id: OrganizationId
		readonly name: string
		readonly slug?: string | null
		readonly logoUrl?: string | null
	}
}

/** The oldest membership decides the flow (today's `routes/_app/onboarding/index.tsx` query). */
const membershipStream = (userId: UserId): Stream.Stream<OnboardingMessage, never, ClientData> =>
	withData((data) =>
		data.liveQueryStream<MembershipRow, OnboardingMessage>(
			(q) =>
				q
					.from({ member: data.collections.organizationMemberCollection })
					.innerJoin({ org: data.collections.organizationCollection }, ({ member, org }) =>
						eq(member.organizationId, org.id),
					)
					.where(({ member }) => eq(member.userId, userId))
					.orderBy(({ member }) => member.createdAt, "asc")
					.findOne(),
			(rows) => {
				const row = rows[0]
				return OnboardingMessage.UpdatedMembership({
					membership:
						row === undefined
							? null
							: {
									organizationId: row.org.id,
									memberId: row.member.id,
									name: row.org.name,
									slug: row.org.slug ?? null,
									isOwner: row.member.role === "owner",
									logoUrl: row.org.logoUrl ?? null,
								},
				})
			},
			// The org sources start as last load's set: a just-made org's membership is missing until
			// its source answers, not "no membership".
			{ holdEmptyUntil: data.orgSourcesSettled },
		),
	)

const OnboardingDef = Hazel.component({
	name: "OnboardingPage",
	props: OnboardingProps,
	model: OnboardingModel,
	message: OnboardingMessage,
})

type H = Parameters<Parameters<typeof OnboardingDef.make>[0]["view"]>[0]

/** Both known: the flow starts on the URL's step when it is one of the flow's, else on welcome. */
const startWhenReady = (
	starting: Extract<OnboardingPhase, { readonly _tag: "Starting" }>,
	urlStep: string | null,
	restored: OnboardingData | null,
): OnboardingPhase => {
	const { membership, browserTimezone } = starting
	if (membership === undefined || browserTimezone === null) return starting
	const kind = flowKindOf(membership)
	return OnboardingPhase.Running({
		flow: { ...kind, membership, browserTimezone },
		step: stepFromUrl(urlStep, kind) ?? "welcome",
		direction: "forward",
		data: restored ?? emptyData,
	})
}

/** As the flow starts for a creator with no workspace: the one to suggest is looked up. */
const commandsOnStart = (phase: OnboardingPhase) =>
	phase._tag === "Running" && phase.flow.createsWorkspace ? [SuggestWorkspace.make({})] : []

/** Before the flow runs, or while it still can: finishing it must not race a redirect. */
const canRedirect = (phase: OnboardingPhase): boolean =>
	phase._tag === "Starting" ||
	(phase._tag === "Running" && phase.step !== "finalization" && phase.step !== "completed")

/** The step entered, and the URL replaced to name it. */
const enter = (running: Running, step: Step, direction: Direction, data = running.data): Running => ({
	...running,
	step,
	direction,
	data,
})

/** The panel's card: a line for where the flow is. */
const TAGLINES = {
	welcome: "A calm, fast home for your team's conversations.",
	profileInfo: "Real names keep conversations human, and make people easy to find.",
	workspace: "One workspace holds your team's channels, people and history.",
	useCases: "From a team of one to a thousand: the same quiet, focused space.",
	role: "Everyone works differently. Hazel stays out of the way for all of them.",
	timezoneSelection: "Spread across the map? Everyone's local time is one glance away.",
	themeSelection: "Light, dark, and an accent of your own.",
	import: "Moving from Slack or Discord? Your channels and their history come along.",
	teamInvitation: "It's better together. Bring the people you work with.",
	finalization: "Almost there.",
	completed: "Almost there.",
} as const satisfies Readonly<Record<Step, string>>

const panel = (h: H, tagline: string) =>
	h.extension(BrandPanel, { pictures: "/images/onboarding", homeHref: "/", tagline })

/**
 * The flow's frame: the brand panel beside a `flow` column, whose stage keeps every step's
 * heading and its Back and Continue row in place. `rows` end on the step.
 */
const frame = (h: H, tagline: string, ...rows: ReadonlyArray<unknown>) =>
	h.screen
		.surface("centered")
		.flow()
		.aside(panel(h, tagline))
		.children(...(rows as Array<never>))

/** Alone on the stage, between two spacers. */
const waiting = (h: H) =>
	frame(
		h,
		TAGLINES.welcome,
		h.stack
			.key("waiting")
			.align("center")
			.children(h.spacer, h.progress.style("spinner").label("Loading..."), h.spacer),
	)

/**
 * "Step 2 of 8" over its segments, for the steps that ask something. The welcome draws the same
 * bar empty, saying how many there are, so the first step's heading starts where the welcome's did.
 */
const progress = (h: H, running: Running) => {
	const at = progressOf(running.step, running.flow)
	if (at !== null)
		return h.stepper
			.key("progress")
			.steps(at.total)
			.current(at.current)
			.label(`Step ${at.current} of ${at.total}`)
	if (running.step !== "welcome") return null
	const total = stepCountOf(running.flow)
	return h.stepper.key("progress").steps(total).current(0).label(`${total} short steps`)
}

/**
 * The step, drawn straight into the frame (its last row, the stage). Each step's root has its own
 * key, so a step entered is a new element and plays its enter motion.
 */
const stepView = (h: H, running: Running, suggestion: WorkspaceSuggestion | null) => {
	const input: StepInput<OnboardingMessage> = {
		flow: running.flow,
		data: running.data,
		session: h.props.session,
		theme: h.props.theme,
		nowMs: h.props.nowMs,
		orgId: h.props.orgId,
		shareHost: h.props.shareHost,
		suggestion,
		continued: (patch) => OnboardingMessage.ContinuedStep({ patch }),
		back: OnboardingMessage.RequestedBackStep(),
		createdWorkspace: (workspace) => OnboardingMessage.CreatedWorkspace({ workspace }),
	}
	return onboardingSteps[running.step](h, input)
}

/**
 * The URL for the step entered, and, entering the import step, the answers kept first: it may leave
 * for a provider's OAuth (the URL's first step is never stored: it may be that return, still being read).
 */
const commandsFor = (orgId: OrganizationId | null, step: Step, data: OnboardingData) => [
	...(step === "import" ? [StoreOnboardingAnswers.make({ data })] : []),
	Navigate.make({ href: onboardingHref(orgId, step), replace: true }),
]

export const OnboardingPageNoDeps = OnboardingDef.make({
	// Back on the import step from a provider's OAuth: the answers given before it come back.
	init: ($) =>
		$.set({
			phase: OnboardingPhase.Starting({ browserTimezone: null }),
			restored: null,
			suggestion: null,
		}).run(
			ReadBrowserTimezone.make({}),
			...($.props.urlStep === "import" ? [ReadOnboardingAnswers.make({})] : []),
		),
	update: {
		CompletedReadBrowserTimezone: ($, { browserTimezone }) => {
			const { phase } = $.model
			if (phase._tag !== "Starting") return $.model
			const next = startWhenReady(
				OnboardingPhase.Starting({ ...phase, browserTimezone }),
				$.props.urlStep,
				$.model.restored,
			)
			return $.evolve({ phase: () => next }).run(...commandsOnStart(next))
		},
		// A running flow keeps its user type; the membership itself stays current.
		UpdatedMembership: ($, { membership }) => {
			const { phase } = $.model
			if (phase._tag === "Starting") {
				const next = startWhenReady(
					OnboardingPhase.Starting({ ...phase, membership }),
					$.props.urlStep,
					$.model.restored,
				)
				return $.evolve({ phase: () => next }).run(...commandsOnStart(next))
			}
			if (phase._tag === "Leaving") return $.model
			// The workspace made in this flow stays the flow's until its membership has synced.
			const made = phase.flow.membership
			if (made !== null && made.memberId === null && membership?.organizationId !== made.organizationId)
				return $.model
			return $.evolve({ phase: () => ({ ...phase, flow: { ...phase.flow, membership } }) })
		},
		// The URL moved the flow (the browser's back and forward): follow it.
		ChangedUrlStep: ($, { step: value }) => {
			const { phase } = $.model
			if (phase._tag !== "Running") return $.model
			const step = stepFromUrl(value, phase.flow)
			if (step === null || step === phase.step) return $.model
			return $.evolve({
				phase: () => enter(phase, step, directionOf(phase.step, step, phase.flow)),
			})
		},
		FoundOnboardedUser: ($) =>
			canRedirect($.model.phase)
				? $.evolve({ phase: () => OnboardingPhase.Leaving() }).run(
						Navigate.make({ href: "/", replace: false }),
					)
				: $.model,
		ContinuedStep: ($, { patch }) => {
			const { phase } = $.model
			if (phase._tag !== "Running") return $.model
			const step = nextStep(phase.step, phase.flow)
			const data = { ...phase.data, ...patch }
			return $.evolve({ phase: () => enter(phase, step, "forward", data) }).run(
				...commandsFor($.props.orgId, step, data),
			)
		},
		CreatedWorkspace: ($, { workspace }) => {
			const { phase } = $.model
			if (phase._tag !== "Running") return $.model
			const synced = phase.flow.membership
			// Its membership may have synced first: that one already has the member's id.
			const membership: Membership =
				synced !== null && synced.organizationId === workspace.organizationId
					? synced
					: { ...workspace, memberId: null, isOwner: true }
			const step = nextStep(phase.step, phase.flow)
			return $.evolve({
				phase: () => ({ ...enter(phase, step, "forward"), flow: { ...phase.flow, membership } }),
			}).run(...commandsFor($.props.orgId, step, phase.data))
		},
		SuggestedWorkspace: ($, { suggestion }) => $.evolve({ suggestion: () => suggestion }),
		RequestedBackStep: ($) => {
			const { phase } = $.model
			if (phase._tag !== "Running") return $.model
			const step = previousStep(phase.step, phase.flow)
			return step === null
				? $.model
				: $.evolve({ phase: () => enter(phase, step, "backward") }).run(
						...commandsFor($.props.orgId, step, phase.data),
					)
		},
		RestoredAnswers: ($, { data }) => {
			const { phase } = $.model
			if (data === null || phase._tag === "Leaving") return $.model
			return phase._tag === "Starting"
				? $.evolve({ restored: () => data })
				: $.evolve({ phase: () => ({ ...phase, data }) })
		},
	},
	subscriptions: ({ props }) => {
		const user = props.session.user
		return [
			user === null
				? null
				: Subscription.make("membership", [user.id], ([userId]) => membershipStream(userId)),
			Subscription.make("urlStep", [props.urlStep ?? ""], ([step]) =>
				Stream.make(OnboardingMessage.ChangedUrlStep({ step: step === "" ? null : step })),
			),
			user?.isOnboarded === true
				? Subscription.make("onboarded", Stream.make(OnboardingMessage.FoundOnboardedUser()))
				: null,
		]
	},
	// `AppShell` waits for `user.me`; onboarding also waits for its flow to be known.
	view: (h, model) =>
		h.props.session.user === null || model.phase._tag !== "Running"
			? waiting(h)
			: frame(
					h,
					TAGLINES[model.phase.step],
					progress(h, model.phase),
					stepView(h, model.phase, model.suggestion),
				),
})

/**
 * The page with its Commands and the tab's answer storage, on the host's `ClientData`, `HazelRpc`,
 * `HazelApiClient` and app requests (the import step's migration wizard calls the API).
 */
export const OnboardingPage = OnboardingPageNoDeps.pipe(
	Component.provide(
		Layer.mergeAll(
			ReadBrowserTimezone.layer,
			ReadOnboardingAnswers.layer,
			StoreOnboardingAnswers.layer,
			SuggestWorkspace.layer,
			chatMigrationBackendLayer,
		).pipe(Layer.provideMerge(onboardingAnswersLayer)),
	),
)
