/**
 * The rule editor's live preview seam: what the editor hands the preview on every render, and where it
 * draws it (the editor's side column, under the cards on a phone). Until the preview lands the editor
 * draws nothing there.
 */
import type * as Customers from "@hazel/domain/customers"
import type { CustomerSignalRuleId, OrganizationId } from "@hazel/schema"
import type { Tessera } from "@hazel/ui/vocabulary/index"
import type { Option } from "effect"
import type { RuleForm } from "./model"

export interface RulePreviewInput {
	readonly organizationId: OrganizationId
	readonly orgSlug: string
	/** Null: a new rule, so the dry run compares with nothing saved. */
	readonly ruleId: CustomerSignalRuleId | null
	readonly form: RuleForm
	/** The draft to dry-run; none while a field is invalid. */
	readonly draft: Option.Option<Customers.RuleDraft>
	readonly currency: string
	readonly nowMs: number
}

/** The preview will replace this with its `RulePreview` child (keyed by the rule, its dry run debounced on `draft`). */
export const rulePreview = <Msg>(_h: Tessera.H<Msg>, _input: RulePreviewInput): Tessera.NoTextInput<Msg> =>
	null
