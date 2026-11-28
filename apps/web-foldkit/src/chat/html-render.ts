import {
	HTML_RENDER_DEFAULT_THEMES,
	type HtmlRenderDisplayMode,
	type HtmlRenderTheme,
	type HtmlRenderThemeVariable,
	htmlRenderThemeFragment,
} from "@hazel/domain/html-render"

/**
 * HTML renders (`MessageEmbed.html`) on the web: a bot's sandboxed page, framed from a short-lived
 * signed URL. The frame itself is the `HtmlRender` web extension (`html-render-extension.ts`); this
 * module is its theme, its src, the link cooldown and the pointer bookkeeping it shares with the app.
 */

/** Inline frames taller than this show "Show more". */
export const HTML_RENDER_INLINE_MAX_HEIGHT = 600

// THEME

/** Hazel's semantic token behind each page variable (`styles.css`). */
const THEME_TOKENS: Record<Exclude<HtmlRenderThemeVariable, "--font-sans" | "--font-mono">, string> = {
	"--background": "--bg",
	"--foreground": "--fg",
	"--muted": "--muted",
	"--muted-foreground": "--muted-fg",
	"--card": "--overlay",
	"--card-foreground": "--overlay-fg",
	"--border": "--border",
	"--ring": "--ring",
	"--primary": "--primary",
	"--primary-foreground": "--primary-fg",
	"--secondary": "--secondary",
	"--secondary-foreground": "--secondary-fg",
	"--accent": "--primary",
	"--accent-foreground": "--primary-fg",
	"--destructive": "--danger",
	"--destructive-foreground": "--danger-fg",
	"--warning": "--warning",
	"--warning-foreground": "--warning-fg",
	"--success": "--success",
	"--success-foreground": "--success-fg",
	"--code-background": "--muted",
	"--code-foreground": "--secondary-fg",
	"--chart-1": "--chart-1",
	"--chart-2": "--chart-2",
	"--chart-3": "--chart-3",
	"--chart-4": "--chart-4",
	"--chart-5": "--chart-5",
	"--radius": "--radius-lg",
}

/** The app's Inter stack (`--font-sans` in `styles.css`, whose `--font-inter` the frame cannot read). */
const FONT_SANS =
	'Inter, "Inter Variable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif, "Apple Color Emoji", "Segoe UI Emoji"'
const FONT_MONO =
	'"Geist Mono", ui-monospace, "SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace'

/**
 * The page theme from the app's tokens; `readToken` returns a token's computed value. A token that
 * reads empty keeps the default theme's value.
 */
export const themeFromTokens = (
	appearance: HtmlRenderTheme["appearance"],
	readToken: (token: string) => string,
): HtmlRenderTheme => {
	const fallback = HTML_RENDER_DEFAULT_THEMES[appearance].variables
	const variables: Partial<Record<HtmlRenderThemeVariable, string>> = {
		"--font-sans": FONT_SANS,
		"--font-mono": FONT_MONO,
	}
	for (const [name, token] of Object.entries(THEME_TOKENS) as Array<[HtmlRenderThemeVariable, string]>) {
		const value = readToken(token).trim()
		const resolved = value === "" ? fallback[name] : value
		if (resolved !== undefined) variables[name] = resolved
	}
	return { appearance, variables }
}

export const readDocumentTheme = (): HtmlRenderTheme => {
	const root = document.documentElement
	const style = getComputedStyle(root)
	return themeFromTokens(root.classList.contains("dark") ? "dark" : "light", (token) =>
		style.getPropertyValue(token),
	)
}

/**
 * The frame's src: the signed URL with the theme and display mode in its fragment, applied before
 * first paint.
 */
export const frameSrc = (url: string, theme: HtmlRenderTheme, displayMode: HtmlRenderDisplayMode): string =>
	`${url.split("#", 1)[0]}${htmlRenderThemeFragment(theme, displayMode)}`

/**
 * At most one link per activation window (about 5s): the desktop opener does not consume the
 * gesture the way `window.open` does.
 */
const LINK_COOLDOWN_MS = 5_000
let lastLinkAt = Number.NEGATIVE_INFINITY

/** Takes this window's one link, if it is free (the list's frames and these share it). */
export const takeLinkSlot = () => {
	const now = performance.now()
	if (now - lastLinkAt < LINK_COOLDOWN_MS) return false
	lastLinkAt = now
	return true
}

/** Set on the root while the pointer is outside the app after leaving a frame (`styles.css`). */
export const POINTER_OUTSIDE_ATTRIBUTE = "data-html-render-pointer-outside"

/** What tells the app the pointer is over it again: a move, or coming over an element (a frame's too). */
const POINTER_BACK_EVENTS = ["pointermove", "pointerover"] as const

/**
 * The pointer left a frame, maybe straight out of the window: the browser can keep the app's
 * `:hover` on the frame's row until the app sees the pointer again, so row hover is off until then.
 * A frame also loses the pointer while its list scrolls (`styles.css`) and gets it back, unmoved,
 * when the scroll settles: the app then only hears it come over the frame's element.
 */
export const markPointerOutside = () => {
	const root = document.documentElement
	if (root.hasAttribute(POINTER_OUTSIDE_ATTRIBUTE)) return
	root.setAttribute(POINTER_OUTSIDE_ATTRIBUTE, "")
	const clear = () => {
		root.removeAttribute(POINTER_OUTSIDE_ATTRIBUTE)
		for (const type of POINTER_BACK_EVENTS) window.removeEventListener(type, clear)
	}
	for (const type of POINTER_BACK_EVENTS) window.addEventListener(type, clear)
}
