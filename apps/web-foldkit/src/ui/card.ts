import type { Html, HtmlBuilder } from "foldkit/html"
import { twMerge } from "tailwind-merge"
import { cardStyles } from "~/components/ui/card.styles"
import { heading } from "./heading"

/**
 * The card's class bundle, for a card that must be another element or carry its own layout (a chart
 * frame, a `<details>`). Prefer `card` or `panel`.
 */
export const cardClassName = (className?: string) =>
	twMerge(cardStyles.card, cardStyles.cardDefault, className)
