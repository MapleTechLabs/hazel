import { it, expect } from "vitest"
import { hostGaps } from "./check-host-probes"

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
	].map((test) => "Test Case '-[HazelUITests.HostContractTests test" + test + "]' passed (1 seconds).")
	expect(hostGaps(report.join("\n"))).toEqual([])
	for (const row of report) {
		expect(hostGaps(report.filter((t) => t !== row).join("\n"))).not.toEqual([])
		expect(hostGaps([...report, row].join("\n"))).not.toEqual([])
		expect(hostGaps(report.join("\n").replace(row, row.replace("passed", "skipped")))).not.toEqual([])
	}
})
