import type { PageFixture } from "../page-fixture"
import { notOnboardedRpcs } from "./onboarding"

/**
 * `/onboarding?step=finalization` when `user.finalizeOnboarding` fails: a responder with no answer
 * is the offline backend's typed `InternalServerError`, so the step says why and offers "Try again".
 */
const fixture: PageFixture = {
	rpcs: {
		...notOnboardedRpcs,
		// SAFETY: `answerRpc` turns an `undefined` answer into the RPC's InternalServerError.
		"user.finalizeOnboarding": () => undefined as unknown as object,
	},
}

export default fixture
