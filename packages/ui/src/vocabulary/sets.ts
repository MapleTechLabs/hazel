import type { TextRole } from "@mapletechlabs/tessera/ui/vocabulary/sets"

export * from "@mapletechlabs/tessera/ui/vocabulary/sets"

export const callStageLayouts = ["gallery", "spotlight"] as const
export type CallStageLayout = (typeof callStageLayouts)[number]

export const callTileKinds = ["person", "screen"] as const
export type CallTileKind = (typeof callTileKinds)[number]

export const attachmentLayouts = ["mosaic", "grid", "masonry", "list"] as const
export type AttachmentLayout = (typeof attachmentLayouts)[number]

/** Hazel recipe-only text steps (never a view's `text.role`). */
export const recipeTextSteps = [
	"tiny",
	"micro",
	"reading",
	"snug",
	"headline",
	"hero",
	"stat",
	"modalTitle",
	"modalText",
] as const
export type RecipeTextStep = (typeof recipeTextSteps)[number]
export type TextStep = TextRole | RecipeTextStep
