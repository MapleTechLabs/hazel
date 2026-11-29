// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The import step (today's `steps/import.ts`): bring channels over from Slack or Discord with the
 * shared migration wizard (`chat/migration`). It is optional: its first screen continues as "Skip
 * for now", and finishing a migration continues too. The provider's OAuth comes back to this step's
 * URL, where the wizard picks the return up as it starts.
 */
import type { Hazel } from "@hazel/ui/vocabulary/index"
import { ChatMigration } from "../../chat/migration/ChatMigration"
import { onboardingHref } from "../domain/OnboardingFlow"
import type { StepInput } from "./OnboardingStep"

export const ImportStep = <Msg>(h: Hazel.H<Msg>, { flow, continued, back }: StepInput<Msg>) => {
	// The membership can arrive after the step opens: the wizard waits for it (`ResumedProvider`).
	const organizationId = flow.membership?.organizationId ?? null
	return ChatMigration(h, {
		key: "import",
		props: {
			organizationId,
			returnTo: onboardingHref(organizationId, "import"),
			canSkip: true,
		},
		onEmit: {
			Finished: () => continued({}),
			Skipped: () => continued({}),
			Left: () => back,
		},
	})
}
