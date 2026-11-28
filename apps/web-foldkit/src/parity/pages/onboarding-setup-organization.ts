import type { ComparePage } from "../compare-entry"

/** `/onboarding/setup-organization`: the create-workspace form, centered. */
export default {
	flag: "hazel:native:OnboardingSetupOrganization",
	href: "/onboarding/setup-organization",
	island: '[data-hz-key="onboarding-setup-organization"]',
	wide: true,
	region: "viewport",
	steps: [{ waitFor: "text=Create your workspace >> visible=true" }],
} satisfies ComparePage
