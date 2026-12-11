/**
 * The web's own icons, one per `IconName`, as SVG markup in `icons.generated.ts`.
 */
import { iconSvgs } from "./icons.generated.ts"

const icons: ReadonlyMap<string, string> = new Map(Object.entries(iconSvgs))

/** An icon's SVG; an unknown name draws an empty 18pt box, so a bad name never throws in a view. */
export const svg = (name: string) => icons.get(name) ?? '<svg viewBox="0 0 18 18" aria-hidden="true"></svg>'

/** Draws icon `name` filling `container` (a part with its own recipe size); undefined clears it. */
export const glyph = (container: HTMLElement, name: string | undefined) => {
	container.innerHTML = name === undefined ? "" : svg(name)
	const drawn = container.firstElementChild
	if (!(drawn instanceof SVGElement)) return
	drawn.style.display = "block"
	drawn.style.width = "100%"
	drawn.style.height = "100%"
}
