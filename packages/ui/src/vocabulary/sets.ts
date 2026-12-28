/**
 * Closed option sets for the Tessera UI vocabulary (`src/vocabulary/options.ts` derives Effect
 * Schemas from these lists; default UI styles key on them). Kept as a zero-import leaf module so
 * the generic styling engine (`src/style/`) has zero vocabulary dependencies.
 */

/** `overline` is the kit's uppercase group label (Today, Older); `kbd` a key cap inside a line of text. */
export const textRoles = ["body", "label", "caption", "title", "display", "code", "overline", "kbd"] as const
export type TextRole = (typeof textRoles)[number]

export const textTones = [
	"default",
	"muted",
	"subtle",
	"accent",
	"success",
	"warning",
	"danger",
	"info",
] as const
export type TextTone = (typeof textTones)[number]

/** `text.strong`: on or off, the one weight choice a view has. */
export type TextStrong = boolean

export const buttonVariants = [
	"primary",
	"secondary",
	"outline",
	"ghost",
	"warning",
	"danger",
	"chip",
	"filter",
	"dashed",
	"quiet",
	"tag",
] as const
export type ButtonVariant = (typeof buttonVariants)[number]

export const buttonSizes = ["large", "regular", "small", "xsmall", "toolbar"] as const
export type ButtonSize = (typeof buttonSizes)[number]

export const badgeTones = ["neutral", "accent", "success", "warning", "danger", "info"] as const
export type BadgeTone = (typeof badgeTones)[number]

export const badgeStyles = ["solid", "outline", "quiet", "quietOutline", "plain"] as const
export type BadgeStyle = (typeof badgeStyles)[number]

export const badgeSizes = ["regular", "small", "large"] as const
export type BadgeSize = (typeof badgeSizes)[number]

export const badgeSeverities = ["none", "low", "medium", "high"] as const
export type BadgeSeverity = (typeof badgeSeverities)[number]

export const stackAxes = ["vertical", "horizontal", "reflow"] as const
export type StackAxis = (typeof stackAxes)[number]

export const scrollAxes = ["vertical", "horizontal"] as const
export type ScrollAxis = (typeof scrollAxes)[number]

export const stackDensities = [
	"tight",
	"snug",
	"compact",
	"cozy",
	"regular",
	"relaxed",
	"none",
	"loose",
] as const
export type StackDensity = (typeof stackDensities)[number]

export const fieldWidths = ["auto", "narrow", "regular"] as const
export type FieldWidth = (typeof fieldWidths)[number]

export const stackAligns = ["stretch", "start", "center", "end"] as const
export type StackAlign = (typeof stackAligns)[number]

export const stackInsets = ["none", "page", "bar"] as const
export type StackInset = (typeof stackInsets)[number]

export const frameSurfaces = [
	"none",
	"card",
	"inset",
	"muted",
	"overlay",
	"danger",
	"flush",
	"hint",
	"tile",
	"row",
] as const
export type FrameSurface = (typeof frameSurfaces)[number]

export const screenSurfaces = ["sidebar", "page", "centered", "detail", "panel"] as const
export type ScreenSurface = (typeof screenSurfaces)[number]

export const pushedTabBars = ["visible", "hidden"] as const
export type PushedTabBar = (typeof pushedTabBars)[number]

export const sectionStyles = ["sidebar", "tree", "list", "sticky", "eyebrow"] as const
export type SectionStyle = (typeof sectionStyles)[number]

export const linkTones = ["accent", "muted", "inline"] as const
export type LinkTone = (typeof linkTones)[number]

export const tableFrames = ["none", "card", "band"] as const
export type TableFrame = (typeof tableFrames)[number]

export const tableRowActions = ["lastCell", "trailing"] as const
export type TableRowActions = (typeof tableRowActions)[number]

export const headingSizes = ["auto", "large"] as const
export type HeadingSize = (typeof headingSizes)[number]

export const headingLevels = ["1", "2", "3"] as const
export type HeadingLevel = (typeof headingLevels)[number]

export const avatarPresences = ["none", "online", "away", "busy", "offline"] as const
export type AvatarPresence = (typeof avatarPresences)[number]

export const avatarSizes = [
	"regular",
	"medium",
	"large",
	"xxsmall",
	"xsmall",
	"small",
	"xlarge",
	"inline",
	"row",
] as const
export type AvatarSize = (typeof avatarSizes)[number]

export const avatarCorners = ["auto", "round", "square"] as const
export type AvatarCorners = (typeof avatarCorners)[number]

export const avatarTints = ["none", "accent", "info", "success", "warning", "danger", "neutral"] as const
export type AvatarTint = (typeof avatarTints)[number]

export const providerMarks = ["none", "slack", "discord"] as const
export type ProviderMark = (typeof providerMarks)[number]

export const avatarStackLayouts = ["row", "pair"] as const
export type AvatarStackLayout = (typeof avatarStackLayouts)[number]

export const iconTileTones = ["neutral", "accent", "success", "warning", "danger", "mark"] as const
export type IconTileTone = (typeof iconTileTones)[number]

export const iconTileSizes = ["regular", "small", "xsmall", "fill"] as const
export type IconTileSize = (typeof iconTileSizes)[number]

export const sheetStyles = ["panel", "card"] as const
export type SheetStyle = (typeof sheetStyles)[number]

export const sheetDetents = ["fit", "medium", "large"] as const
export type SheetDetent = (typeof sheetDetents)[number]

export const sheetWidths = ["regular", "narrow", "wide"] as const
export type SheetWidth = (typeof sheetWidths)[number]

export const sheetPlacements = ["center", "top"] as const
export type SheetPlacement = (typeof sheetPlacements)[number]

export const sheetChromes = ["standard", "none"] as const
export type SheetChrome = (typeof sheetChromes)[number]

export const searchFieldStyles = ["field", "bare"] as const
export type SearchFieldStyle = (typeof searchFieldStyles)[number]

export const listRoles = ["list", "listbox"] as const
export type ListRole = (typeof listRoles)[number]

export const dialogSizes = ["regular", "large", "fullscreen"] as const
export type DialogSize = (typeof dialogSizes)[number]

export const dialogIconTones = ["accent", "danger"] as const
export type DialogIconTone = (typeof dialogIconTones)[number]

export const itemUnreadMarks = ["none", "pip", "dot"] as const
export type ItemUnreadMark = (typeof itemUnreadMarks)[number]

export const lineCounts = ["1", "2"] as const
export type LineCount = (typeof lineCounts)[number]

export const itemLeadingSizes = ["regular", "large", "conversation"] as const
export type ItemLeadingSize = (typeof itemLeadingSizes)[number]

export const itemStyles = ["row", "nav", "switcher", "account"] as const
export type ItemStyle = (typeof itemStyles)[number]

export const itemNestings = ["none", "middle", "last"] as const
export type ItemNesting = (typeof itemNestings)[number]

export const emptyIllustrations = ["none", "squirrel"] as const
export type EmptyIllustration = (typeof emptyIllustrations)[number]

export const listDividerKinds = ["date", "unread"] as const
export type ListDividerKind = (typeof listDividerKinds)[number]

export const listAnchors = ["start", "end"] as const
export type ListAnchor = (typeof listAnchors)[number]

export const gridColumns = ["auto", "2", "3", "4", "aside"] as const
export type GridColumns = (typeof gridColumns)[number]

export const gridCompactColumns = ["1", "2", "4"] as const
export type GridCompactColumns = (typeof gridCompactColumns)[number]

export const choiceStyles = ["list", "cards", "segmented", "chips", "swatches"] as const
export type ChoiceStyle = (typeof choiceStyles)[number]

export const toggleStyles = ["switch", "checkbox"] as const
export type ToggleStyle = (typeof toggleStyles)[number]

export const progressStyles = ["bar", "spinner", "inline", "meter"] as const
export type ProgressStyle = (typeof progressStyles)[number]

export const disclosureTones = ["default", "danger"] as const
export type DisclosureTone = (typeof disclosureTones)[number]

export const propertyStyles = ["column", "justified"] as const
export type PropertyStyle = (typeof propertyStyles)[number]

export const bannerStyles = ["callout", "bar"] as const
export type BannerStyle = (typeof bannerStyles)[number]

export const tabTints = [
	"muted",
	"gray",
	"red",
	"orange",
	"yellow",
	"green",
	"teal",
	"blue",
	"purple",
	"pink",
] as const
export type TabTint = (typeof tabTints)[number]

export const tabBarStyles = ["app", "page"] as const
export type TabBarStyle = (typeof tabBarStyles)[number]

export const chartKinds = [
	"line",
	"area",
	"bar",
	"stackedBar",
	"sparkline",
	"barSparkline",
	"distribution",
] as const
export type ChartKind = (typeof chartKinds)[number]

export const chartSizes = ["regular", "small", "medium", "large"] as const
export type ChartSize = (typeof chartSizes)[number]

export const statTrends = ["none", "up", "down"] as const
export type StatTrend = (typeof statTrends)[number]

export const statDeltaTones = ["neutral", "success", "danger"] as const
export type StatDeltaTone = (typeof statDeltaTones)[number]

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
