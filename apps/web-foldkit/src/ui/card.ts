import type { Html, HtmlBuilder } from "foldkit/html"
import { twMerge } from "tailwind-merge"
import { cardStyles } from "~/components/ui/card.styles"
import { heading } from "./heading"

export const cardTitle = <Message>(
	h: HtmlBuilder<Message>,
	options: { readonly className?: string },
	children: Array<Html | string>,
): Html => heading(h, { variant: "section", className: options.className }, children)

export const cardDescription = <Message>(
	h: HtmlBuilder<Message>,
	options: { readonly className?: string },
	children: Array<Html | string>,
): Html => h.p([h.Class(twMerge(cardStyles.cardDescription, options.className))], children)

/**
 * The card's class bundle, for a card that must be another element or carry its own layout (a chart
 * frame, a `<details>`). Prefer `card` or `panel`.
 */
export const cardClassName = (className?: string) =>
	twMerge(cardStyles.card, cardStyles.cardDefault, className)
