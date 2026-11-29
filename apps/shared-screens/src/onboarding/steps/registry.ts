/** Every step of the flow, by its position (`domain/OnboardingFlow.ts`). */
import { RoleStep, TeamSizeStep } from "./ChoiceStep"
import { FinalizationStep } from "./FinalizationStep"
import { ImportStep } from "./ImportStep"
import { InviteStep } from "./InviteStep"
import type { StepRegistry } from "./OnboardingStep"
import { ProfileStep } from "./ProfileStep"
import { ThemeStep } from "./ThemeStep"
import { TimezoneStep } from "./TimezoneStep"
import { WelcomeStep } from "./WelcomeStep"
import { WorkspaceStep } from "./WorkspaceStep"

export const onboardingSteps: StepRegistry = {
	welcome: WelcomeStep,
	profileInfo: ProfileStep,
	workspace: WorkspaceStep,
	timezoneSelection: TimezoneStep,
	themeSelection: ThemeStep,
	useCases: TeamSizeStep,
	role: RoleStep,
	import: ImportStep,
	teamInvitation: InviteStep,
	finalization: FinalizationStep,
	completed: FinalizationStep,
}
