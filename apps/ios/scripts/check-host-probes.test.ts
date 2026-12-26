import { it, expect } from "vitest"
import { hostGaps } from "./check-host-probes"

/** A test case as `xcresulttool get test-results tests` prints it. */
const testCase = (name: string) => ({
	duration: "0,52s",
	durationInSeconds: 0.5179060697555542,
	name: `${name}()`,
	nodeIdentifier: `HostContractTests/${name}()`,
	nodeIdentifierURL: `test://com.apple.xcode/HazelUI/HazelUITests/HostContractTests/${name}`,
	nodeType: "Test Case",
	result: "Passed",
})
const results = (cases: ReadonlyArray<object>) =>
	JSON.stringify({
		devices: [],
		testPlanConfigurations: [],
		testNodes: [
			{
				name: "HazelUI",
				nodeType: "Test Plan",
				result: "Passed",
				children: [
					{
						name: "HazelUITests",
						nodeType: "Unit test bundle",
						children: [{ name: "HostContractTests", nodeType: "Test Suite", children: cases }],
					},
				],
			},
		],
	})

it("rejects a missing binding and missing, duplicated or skipped host interactions", () => {
	const report = [
		"GeneratedBindingsMatchInstalledViews",
		"HoverExitDismissesOnlyItsOwnPresentation",
		"ReenabledMenuDisplaysCurrentValueWithoutDispatching",
		"InlineRowSVGIsBoundedAndCached",
		"ClipboardImageChecksHeadersStreamAndPixelBounds",
		"StalledDropExpiresOnceAndCleansLateFiles",
		"DropKeepsTypedFilesInSourceOrder",
		"DropUsesContentRepresentationAndRejectsBareURLs",
		"MarkedSubmitHonorsNewerDraftWithoutOverwritingIt",
		"AccessibleRowPressPreservesEachAttachmentID",
		"SVGCloseRequiresAnExplicitNextCommand",
		"LightboxMenuDispatchesOnlyTheCurrentLeaf",
		"NextStaysInTheMountedFocusScope",
		"RejectedDeltaIsInert",
		"TransferIsScopedAndConsumableOnlyOnce",
		"HungCommandExpiresExactlyOnce",
		"SelectionReceiptNamesTheActualResponder",
		"ExplicitSubmitCommitsMarkedTextOnce",
		"RevisionCannotSplitAComposedCharacter",
		"ComposerPartState",
		"IntegrationFieldsStartProtected",
		"PinnedJumpCentersRequestedKey",
		"ReplyAndEditCanBeCancelledWithoutSubmitting",
		"SecondaryDialogAction",
		"RangeAdjustmentRejectsObsoleteMenu",
		"SearchResultsAndFooterActivation",
		"ReorderUsesCurrentNeighbors",
		"MediaOverflowOnlyWhilePresent",
		"MixedSelectionActivatesOnce",
	].map((test) => testCase(`test${test}`))
	expect(hostGaps(results(report))).toEqual([])
	for (const row of report) {
		const others = report.filter((test) => test !== row)
		expect(hostGaps(results(others))).not.toEqual([])
		expect(hostGaps(results([...report, row]))).not.toEqual([])
		for (const result of ["Skipped", "Failed", "Expected Failure", "unknown"])
			expect(hostGaps(results([...others, { ...row, result }]))).not.toEqual([])
		for (const nodeType of ["Repetition", "Device", "Test Plan Configuration", "Test Case Run"]) {
			const run = { nodeType, nodeIdentifier: "1", result: "Passed" }
			expect(hostGaps(results([...others, { ...row, children: [run, run] }]))).not.toEqual([])
		}
		const retries = ["Failed", "Passed"].map((result) => ({ nodeType: "Repetition", result }))
		const device = { nodeType: "Device", result: "Passed", children: retries }
		expect(hostGaps(results([...others, { ...row, children: [device] }]))).not.toEqual([])
		const elsewhere = row.nodeIdentifierURL.replace("/HazelUITests/", "/OtherTests/")
		expect(hostGaps(results([...others, { ...row, nodeIdentifierURL: elsewhere }]))).not.toEqual([])
	}
})
