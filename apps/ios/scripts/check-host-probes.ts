import { readFileSync } from "node:fs"
import {
	conformanceGaps,
	obligations,
	profileFrom,
	type Feature,
	type Observation,
} from "../../../packages/ui/src/native/host.ts"

// Only assert contracts which have an independent behavioral observation here.
// The binding test verifies the complete generated registry against Swift providers.
const probes = {
	testIntegrationFieldsStartProtected: ["protectedEntry", "explicitCopy"],
	testPinnedJumpCentersRequestedKey: ["measuredJump"],
	testReplyAndEditCanBeCancelledWithoutSubmitting: ["cancelContext"],
	testSecondaryDialogAction: ["secondaryAction"],
	testRangeAdjustmentRejectsObsoleteMenu: ["adjustRange"],
	testSearchResultsAndFooterActivation: ["searchAndCreate"],
	testReorderUsesCurrentNeighbors: ["reorder"],
	testMediaOverflowOnlyWhilePresent: ["mediaOverflow"],
	testMixedSelectionActivatesOnce: ["mixedSelection"],
} satisfies Record<string, Observation["scenario"][]>
const required = Object.keys(obligations) as Feature[]
// These are host-wide invariants, independent of the selected vocabulary features.
const requiredTests = [
	"testHoverExitDismissesOnlyItsOwnPresentation",
	"testReenabledMenuDisplaysCurrentValueWithoutDispatching",
	"testInlineRowSVGIsBoundedAndCached",
	"testClipboardImageChecksHeadersStreamAndPixelBounds",
	"testStalledDropExpiresOnceAndCleansLateFiles",
	"testDropKeepsTypedFilesInSourceOrder",
	"testDropUsesContentRepresentationAndRejectsBareURLs",
	"testMarkedSubmitHonorsNewerDraftWithoutOverwritingIt",
	"testAccessibleRowPressPreservesEachAttachmentID",
	"testSVGCloseRequiresAnExplicitNextCommand",
	"testLightboxMenuDispatchesOnlyTheCurrentLeaf",
	"testNextStaysInTheMountedFocusScope",
	"testRejectedDeltaIsInert",
	"testTransferIsScopedAndConsumableOnlyOnce",
	"testHungCommandExpiresExactlyOnce",
	"testSelectionReceiptNamesTheActualResponder",
	"testExplicitSubmitCommitsMarkedTextOnce",
	"testRevisionCannotSplitAComposedCharacter",
	"testComposerPartState",
]
export function hostGaps(log: string) {
	const results = [
		...log.matchAll(
			/^Test Case '-\[HazelUITests\.HostContractTests (\w+)\]' (passed|failed|skipped)\b/gm,
		),
	]
	const passed = (name: string) => {
		const matches = results.filter(([, test]) => test === name)
		return matches.length === 1 && matches[0]?.[2] === "passed"
	}
	const observed: Observation[] = Object.entries(probes).flatMap(([name, scenarios]) =>
		passed(name) ? scenarios.map((scenario) => ({ scenario, outcome: "passed" as const })) : [],
	)
	const installed = profileFrom(passed("testGeneratedBindingsMatchInstalledViews") ? required : [])
	return [
		...conformanceGaps(required, installed, observed),
		...requiredTests.filter((name) => !passed(name)).map((name) => name + " must pass exactly once"),
	]
}
if (import.meta.main) {
	const log = process.argv[2]
	if (!log) throw new Error("Provide an Xcode test log")
	const gaps = hostGaps(readFileSync(log, "utf8"))
	if (gaps.length > 0) throw new Error(gaps.join("\n"))
}
