import type { Attribute, Html, HtmlBuilder } from "foldkit/html"
import { twMerge } from "tailwind-merge"
import { tabsStyles } from "~/components/ui/tabs.styles"
import { pressFeedback } from "../platform/feedback"

/**
 * A horizontal tab list whose selection is the route (the chat tab bar and the channel settings
 * tabs). Hover and focus rings are native CSS; `ui/tabs.ts` is the stateful kit.
 */

/** A horizontal tab's classes, for a tab drawn as a button (`ariaButton`) rather than by `tabView`. */
export const tabClassName = (className?: string) => twMerge(...tabsStyles.tab("horizontal", false), className)

/** The selected tab's underline, for a tab drawn by its caller. */
export const tabIndicatorClassName = () => twMerge(...tabsStyles.selectionIndicator("horizontal"))
