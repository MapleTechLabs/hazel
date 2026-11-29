import { twMerge } from "tailwind-merge"
import { linkStyles } from "~/components/ui/link.styles"

/** Port of `components/ui/link.tsx` class composition (React Aria Link + `cx`). */
export const linkClassName = (options: { readonly hasHref: boolean; readonly className?: string }) =>
	twMerge(twMerge(linkStyles(options)), options.className)
