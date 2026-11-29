import type { ComparePage } from "../compare-entry"

/** PC9: the "Benchmarks" thread of #general open in the thread panel beside the channel (a phone's covers it). */
export default {
	flag: "hazel:native:ChatChannel",
	href: "/hazel/chat/00000005-0000-4000-8000-000000000001",
	island: '[data-hz-key="channel-list"] > *',
	wide: true,
	region: "viewport",
	steps: [
		{ waitFor: "text=Off to update the benchmarks with the release build." },
		{ click: "text=3 Messages" },
		{ waitFor: "text=Numbers in an hour." },
	],
} satisfies ComparePage
