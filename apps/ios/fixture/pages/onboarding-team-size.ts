import type { PageFixture } from "../page-fixture"
import { notOnboardedRpcs } from "./onboarding"

/**
 * The creator flow's steps (team size, import, invite): Ada, not onboarded, owns the fixture
 * workspace, so she is its creator. Shared with `onboarding-import.ts` and `onboarding-invite.ts`.
 */
export const creator: PageFixture = { rpcs: notOnboardedRpcs }

export default creator
