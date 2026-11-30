import type { Layout } from "@hazel/shared-screens/app/screens"

/** `useSidebar().isMobile`: the viewport the phone layout is for (the shell, sheets for menus). */
export const MOBILE_QUERY = "(max-width: 767px)"

/** The route registry's layout (`Layout`) for the shell's: stacked under the breakpoint. */
export const layoutOf = (isMobile: boolean): Layout => (isMobile ? "stacked" : "split")

/** The layout now, for a host callback that runs outside the shell's model (the switcher, `/`). */
export const currentLayout = (): Layout => layoutOf(globalThis.matchMedia?.(MOBILE_QUERY).matches ?? false)
