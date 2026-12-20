import { hazelBuilder } from "@mapletechlabs/tessera/ui/hazel"
import { button } from "@mapletechlabs/tessera/ui/style/recipes/button"

// Customer tags use the caption's natural spacing, even inside a tracked body label.
export const buttonOverride = hazelBuilder.extendRecipe(button, {
	compounds: [{ when: { variant: "tag" }, style: { root: { tracking: null } } }],
})
