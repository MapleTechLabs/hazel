import type * as Component from "@effect/ui/Component"
import * as Tessera from "@mapletechlabs/tessera"
import { actionMenu, type ActionMenu } from "@mapletechlabs/tessera/ui/vocabulary/sectionAction"
import { Presentation } from "./annotations.ts"
import * as Spec from "./spec.ts"
import type { TagKey, Tags } from "./spec.ts"

export * from "@mapletechlabs/tessera"
export { Presentation, actionMenu, type ActionMenu }
export type { TagKey, TagName } from "./spec.ts"

export type PublicKey = Tessera.PublicKey<Tags>
export type EventsOf<K extends TagKey> = Tessera.EventsOf<Tags[K]>
export type Hz<Msg, R, K extends TagKey> = Tessera.Hz<Msg, R, K, Tags[K]>
export type H<Msg> = Tessera.H<Tags, Msg>
export type TesseraTags<Msg> = Tessera.TesseraTags<Tags, Msg>
export type Elements = Tessera.Elements<Tags>
export type Subset<K extends PublicKey> = Tessera.Elements<Tags, K>
export type Composite<Name extends string, P, Ev extends string> = Tessera.Composite<Tags, Name, P, Ev>
export const Elements: Elements | undefined = undefined

export const { tag, textParents, vocabulary, component, composite, subset } = Tessera.defineVocabulary(
	Spec.tags,
)

/** The design system without Hazel's product tags (`Spec.hazelKeys`). */
export type CoreKey = Exclude<PublicKey, Spec.HazelKey>

const isCoreKey = (key: Spec.TagKey): key is CoreKey =>
	key !== "slot" &&
	key !== "ext" &&
	key !== "action" &&
	!(Spec.hazelKeys as ReadonlyArray<string>).includes(key)

/** Every core tag, in the vocabulary's order. */
export const coreKeys: ReadonlyArray<CoreKey> = Spec.tagKeys.filter(isCoreKey)

/** `Component.define` with the core vocabulary: every tag but Hazel's product ones. */
export const core: Component.Define<Subset<CoreKey>> = subset(coreKeys)
