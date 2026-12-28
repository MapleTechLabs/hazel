import { Data, Effect, Match, Result } from "effect"
import type { Json } from "@mapletechlabs/tessera/native/wire"
import type * as Spec from "../vocabulary/spec.ts"
import type { NativeNode } from "./host.ts"

type Tag = typeof Spec.tags
type Member = {
	[
		K in keyof Tag
	]: `${K}.${(keyof Tag[K]["props"] & string) | (keyof Tag[K]["events"] & string) | Tag[K]["slots"][number] | Tag[K]["commands"][number]}`
}[keyof Tag]

// Incremental contracts. Each obligation has a vocabulary member and an independent scenario.
export const obligations = {
	"textField.secret": "protectedEntry",
	"textField.copyable": "explicitCopy",
	"composer.context": "cancelContext",
	"dialog.secondaryActions": "secondaryAction",
	"contextMenu.change": "adjustRange",
	"select.footer": "searchAndCreate",
	"tabBar.move": "reorder",
	"attachmentGrid.pressMore": "mediaOverflow",
	"toggle.indeterminate": "mixedSelection",
	"list.scrollTo": "measuredJump",
} as const satisfies Partial<Record<Member, string>>
export type Feature = keyof typeof obligations
export type Profile = Readonly<Record<Feature, boolean>>

export function profileFrom(installed: readonly string[]): Profile {
	return Object.fromEntries(Object.keys(obligations).map((k) => [k, installed.includes(k)])) as Profile
}

export class MissingHostBindingError extends Data.TaggedError("MissingHostBindingError")<{
	readonly features: ReadonlyArray<Feature>
}> {
	override get message() {
		return `Missing host binding: ${this.features.join(", ")}`
	}
}

const ranges = (groups: Json | undefined): boolean =>
	Array.isArray(groups) &&
	groups.some(
		(group) =>
			group &&
			typeof group === "object" &&
			!Array.isArray(group) &&
			Array.isArray(group.entries) &&
			group.entries.some(
				(item: Json) =>
					item &&
					typeof item === "object" &&
					!Array.isArray(item) &&
					"range" in item &&
					item.range != null,
			),
	)

export const requirements = (node: NativeNode): Feature[] => {
	const prop = (k: string) => node.sent.get(k)?.value
	const slot = (k: string) =>
		node.children.some((child) => child.tag === "ts:slot" && child.sent.get("name")?.value === k)
	return Match.value(node.tag).pipe(
		Match.withReturnType<Feature[]>(),
		Match.when("ts:textField", () => [
			...(prop("secret") ? ["textField.secret" as const] : []),
			...(prop("copyable") ? ["textField.copyable" as const] : []),
		]),
		Match.when("ts:composer", () => (prop("context") ? ["composer.context"] : [])),
		Match.when("ts:dialog", () => (slot("secondaryActions") ? ["dialog.secondaryActions"] : [])),
		Match.when("ts:select", () => (slot("footer") ? ["select.footer"] : [])),
		Match.when("ts:contextMenu", () => (ranges(prop("entries")) ? ["contextMenu.change"] : [])),
		Match.when("ts:tabBar", () => (node.events?.handlers.move ? ["tabBar.move"] : [])),
		Match.when("ts:toggle", () => (prop("indeterminate") ? ["toggle.indeterminate"] : [])),
		Match.when("ts:attachmentGrid", () => (prop("more") ? ["attachmentGrid.pressMore"] : [])),
		// Tags are open strings (extensions add their own): any other one asks for nothing.
		Match.orElse(() => []),
	)
}

export function linkResult(
	profile: Profile,
	features: readonly Feature[],
): Result.Result<void, MissingHostBindingError> {
	const missing = features.filter((feature) => profile[feature] !== true)
	return missing.length === 0
		? Result.void
		: Result.fail(new MissingHostBindingError({ features: missing }))
}

export const link = (
	profile: Profile,
	features: readonly Feature[],
): Effect.Effect<void, MissingHostBindingError> => Effect.fromResult(linkResult(profile, features))

export type Probe = (typeof obligations)[Feature]
export type Observation = { readonly scenario: Probe; readonly outcome: "passed" | "failed" | "pending" }

export type ConformanceGap =
	| { readonly _tag: "NotInstalled"; readonly feature: Feature; readonly scenario: Probe }
	| { readonly _tag: "DidNotRun"; readonly feature: Feature; readonly scenario: Probe }
	| {
			readonly _tag: "RanMultipleTimes"
			readonly feature: Feature
			readonly scenario: Probe
			readonly count: number
	  }
	| {
			readonly _tag: "DidNotPass"
			readonly feature: Feature
			readonly scenario: Probe
			readonly outcome: "failed" | "pending"
	  }

export function conformanceGaps(
	required: readonly Feature[],
	installed: Profile,
	results: readonly Observation[],
): ReadonlyArray<ConformanceGap> {
	return required.flatMap((feature): ConformanceGap[] => {
		const scenario = obligations[feature]
		const observations = results.filter((result) => result.scenario === scenario)
		if (!installed[feature]) return [{ _tag: "NotInstalled", feature, scenario }]
		if (!observations.length) return [{ _tag: "DidNotRun", feature, scenario }]
		if (observations.length > 1)
			return [{ _tag: "RanMultipleTimes", feature, scenario, count: observations.length }]
		const failed = observations.find((result) => result.outcome !== "passed")
		if (failed)
			return [
				{ _tag: "DidNotPass", feature, scenario, outcome: failed.outcome as "failed" | "pending" },
			]
		return []
	})
}

export {
	ExtensionLinkError,
	type ExtensionLinkIssue,
	linkExtensions,
	linkExtensionsResult,
} from "@mapletechlabs/tessera/native/capabilities"
