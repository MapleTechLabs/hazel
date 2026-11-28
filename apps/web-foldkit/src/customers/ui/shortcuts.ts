import type { Html, HtmlBuilder } from "foldkit/html"
import { twMerge } from "tailwind-merge"
import { kbd as keyCap } from "../../ui/kbd"

/** Keyboard hints: one key cap. */

export const kbd = <M>(h: HtmlBuilder<M>, key: string, className?: string): Html =>
	keyCap(h, { size: "sm", className: twMerge("max-md:hidden", className) }, key)
