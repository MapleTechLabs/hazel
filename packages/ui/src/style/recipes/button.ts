import { hazelBuilder } from "@mapletechlabs/tessera/hazel"
import { button } from "@mapletechlabs/tessera/style/recipes/button"

// Customer tags use the caption's natural spacing, even inside a tracked body label.
export const buttonOverride = hazelBuilder.extendRecipe(button, {
	compounds: [{ when: { variant: "tag" }, style: { root: { tracking: null } } }],
})
