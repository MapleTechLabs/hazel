/**
 * The welcome step: who the flow is for, what it will ask (one line per chapter, not per step),
 * and "Get started".
 */
import type { IconName } from "@hazel/ui/vocabulary/options"
import type { Tessera } from "@hazel/ui/vocabulary/index"
import { StepFrame } from "../components/StepLayout"
import type { Flow } from "../domain/OnboardingFlow"
import type { StepInput } from "./OnboardingStep"

interface Chapter {
	readonly icon: IconName
	readonly title: string
	readonly detail: string
}

const PROFILE: Chapter = { icon: "user", title: "Introduce yourself", detail: "Your name and what you do" }
/** A creator is also asked how big the team is (`useCases`). */
const CREATOR_PROFILE: Chapter = { ...PROFILE, detail: "Your name, your team's size and what you do" }
const WORKSPACE: Chapter = {
	icon: "office",
	title: "Create your workspace",
	detail: "A name and a URL for your team's home",
}
const PREFERENCES: Chapter = {
	icon: "paintbrush",
	title: "Make it yours",
	detail: "Your time zone, accent color and theme",
}
const TEAM: Chapter = {
	icon: "user-plus",
	title: "Bring your team",
	detail: "Import from Slack or Discord and invite teammates, or skip for now",
}

/** The flow's chapters, in its order (`OnboardingFlow.ts`). */
export const chaptersOf = (flow: Pick<Flow, "userType" | "createsWorkspace">): ReadonlyArray<Chapter> =>
	flow.userType === "invited"
		? [PROFILE, PREFERENCES]
		: flow.createsWorkspace
			? [CREATOR_PROFILE, WORKSPACE, PREFERENCES, TEAM]
			: [CREATOR_PROFILE, PREFERENCES, TEAM]

const chapterRow = <Msg>(h: Tessera.H<Msg>, chapter: Chapter) =>
	h.item
		.key(chapter.title)
		.title(chapter.title)
		.subtitle(chapter.detail)
		.subtitleLines("2")
		.leadingSize("large")
		.leading(h.iconTile.name(chapter.icon))

export const WelcomeStep = <Msg>(h: Tessera.H<Msg>, { flow, continued }: StepInput<Msg>) => {
	const isCreator = flow.userType === "creator"
	return StepFrame(
		h,
		{
			key: "welcome",
			header: {
				title: isCreator ? "Welcome to Hazel" : `Welcome to ${flow.membership?.name ?? "Hazel"}`,
				description: isCreator
					? "Let's get your team's workspace ready. It takes about two minutes."
					: "A few details about you and you're in. It takes about a minute.",
			},
			navigation: { onContinue: continued({}), onBack: null, continueLabel: "Get started" },
		},
		h.frame
			.key("chapters")
			.surface("flush")
			.children(...chaptersOf(flow).map((chapter) => chapterRow(h, chapter))),
	)
}
