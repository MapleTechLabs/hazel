import { execFileSync } from "node:child_process"
import { Schema } from "effect"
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

/** A node of `xcresulttool get test-results tests`: a plan, a bundle, a suite, a case or a repetition. */
interface TestNode {
	readonly nodeType: string
	readonly nodeIdentifierURL?: string | undefined
	readonly result?: string | undefined
	readonly children?: ReadonlyArray<TestNode> | undefined
}
const TestNode: Schema.Codec<TestNode> = Schema.Struct({
	nodeType: Schema.String,
	nodeIdentifierURL: Schema.optional(Schema.String),
	result: Schema.optional(Schema.String),
	children: Schema.optional(Schema.Array(Schema.suspend(() => TestNode))),
})
const decodeResults = Schema.decodeUnknownSync(
	Schema.fromJsonString(Schema.Struct({ testNodes: Schema.Array(TestNode) })),
)
const casesOf = (node: TestNode): ReadonlyArray<TestNode> =>
	node.nodeType === "Test Case" ? [node] : (node.children ?? []).flatMap(casesOf)
/** The nodes that split one case into several runs of it. */
const runTypes = new Set(["Repetition", "Device", "Test Plan Configuration", "Test Case Run"])
const runsOf = (node: TestNode): number =>
	(node.children ?? []).reduce(
		(runs, child) => runs + (runTypes.has(child.nodeType) ? 1 : 0) + runsOf(child),
		0,
	)

/**
 * What the run did not prove, from its result bundle's test results (JSON). Not from the log: the
 * simulator's own messages can land in the middle of a "Test Case ... passed" line there.
 */
export function hostGaps(results: string) {
	const cases = decodeResults(results).testNodes.flatMap(casesOf)
	const passed = (name: string) => {
		const matches = cases.filter((test) =>
			test.nodeIdentifierURL?.endsWith(`/HazelUITests/HostContractTests/${name}`),
		)
		const test = matches[0]
		return matches.length === 1 && test?.result === "Passed" && runsOf(test) <= 1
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
	const bundle = process.argv[2]
	if (!bundle) throw new Error("Provide an Xcode result bundle")
	const gaps = hostGaps(
		execFileSync(
			"xcrun",
			["xcresulttool", "get", "test-results", "tests", "--path", bundle, "--compact"],
			{
				encoding: "utf8",
				maxBuffer: 256 * 1024 * 1024,
			},
		),
	)
	if (gaps.length > 0)
		throw new Error(gaps.map((gap) => (typeof gap === "string" ? gap : JSON.stringify(gap))).join("\n"))
}
