// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The `ImageCrop` extension on the web (lane PS7): today's crop area (`crop-area.tsx` and
 * `use-crop-interaction.ts`): the image fitted into 400px, shaded outside a square with thirds
 * lines, dragged to move and from its corners to resize. The drag is the extension's own; it
 * reports the square when the pointer is released.
 */
import { ImageCropExtension } from "@hazel/shared-screens/my-settings/ImageCrop"
import {
	type CropRect,
	type Drag,
	type DragMode,
	displaySizeOf,
	dragTo,
} from "@hazel/shared-screens/my-settings/pages/profile/crop"
import { registerWebExtension } from "@hazel/ui/web/extensions"

type Props = typeof ImageCropExtension.props.Type
type Corner = "nw" | "ne" | "sw" | "se"

const CORNERS: ReadonlyArray<Corner> = ["nw", "ne", "sw", "se"]
const CORNER_CURSOR = {
	nw: "nwse-resize",
	ne: "nesw-resize",
	sw: "nesw-resize",
	se: "nwse-resize",
} satisfies Record<Corner, string>
const THIRDS = [
	"absolute top-1/3 right-0 left-0 h-px bg-white/30",
	"absolute top-2/3 right-0 left-0 h-px bg-white/30",
	"absolute top-0 bottom-0 left-1/3 w-px bg-white/30",
	"absolute top-0 bottom-0 left-2/3 w-px bg-white/30",
]

const px = (value: number) => `${value}px`

const div = (document: Document, className: string) => {
	const node = document.createElement("div")
	node.className = className
	return node
}

registerWebExtension(ImageCropExtension, (container, initial, send) => {
	const document = container.ownerDocument
	const window = document.defaultView
	let props: Props = initial
	let crop: CropRect = initial.crop
	let drag: Drag | null = null

	const root = div(document, "relative mx-auto touch-none select-none")
	const image = document.createElement("img")
	image.alt = "Crop preview"
	image.className = "absolute inset-0 size-full object-contain"
	image.draggable = false
	const shades = [0, 1, 2, 3].map(() => div(document, "absolute bg-black/60"))
	const box = div(document, "absolute border-2 border-white")
	const thirds = div(document, "pointer-events-none absolute inset-0")
	thirds.append(...THIRDS.map((className) => div(document, className)))
	box.append(thirds)
	const handles = CORNERS.map((corner) => {
		const handle = div(document, "absolute size-3 rounded-sm bg-white shadow-md")
		handle.style.cursor = CORNER_CURSOR[corner]
		return { corner, handle }
	})
	root.append(image, ...shades, box, ...handles.map(({ handle }) => handle))
	container.replaceChildren(root)

	const draw = () => {
		const display = displaySizeOf(props)
		const x = crop.x * display.scale
		const y = crop.y * display.scale
		const size = crop.size * display.scale
		if (image.getAttribute("src") !== props.src) image.src = props.src
		root.style.width = px(display.width)
		root.style.height = px(display.height)
		const [top, bottom, left, right] = shades
		Object.assign(top.style, { top: "0", left: "0", right: "0", height: px(y) })
		Object.assign(bottom.style, {
			bottom: "0",
			left: "0",
			right: "0",
			height: px(display.height - y - size),
		})
		Object.assign(left.style, { left: "0", top: px(y), height: px(size), width: px(x) })
		Object.assign(right.style, {
			right: "0",
			top: px(y),
			height: px(size),
			width: px(display.width - x - size),
		})
		Object.assign(box.style, { left: px(x), top: px(y), width: px(size), height: px(size) })
		box.style.cursor = drag === null ? "grab" : "grabbing"
		for (const { corner, handle } of handles) {
			handle.style.left = px(corner === "nw" || corner === "sw" ? x - 6 : x + size - 6)
			handle.style.top = px(corner === "nw" || corner === "ne" ? y - 6 : y + size - 6)
		}
	}

	const onMove = (event: PointerEvent) => {
		if (drag === null) return
		crop = dragTo(props, drag, event.clientX, event.clientY)
		draw()
	}
	const onUp = () => {
		if (drag === null) return
		drag = null
		stopListening()
		draw()
		send("change", { crop })
	}
	const stopListening = () => {
		window?.removeEventListener("pointermove", onMove)
		window?.removeEventListener("pointerup", onUp)
		window?.removeEventListener("pointercancel", onUp)
	}
	const press = (mode: DragMode) => (event: PointerEvent) => {
		if (event.button !== 0) return
		event.preventDefault()
		event.stopPropagation()
		drag = { mode, startX: event.clientX, startY: event.clientY, startCrop: crop }
		// Captured, the release reaches us even past the window's edge; a cancel ends the drag too.
		if (event.currentTarget instanceof Element) event.currentTarget.setPointerCapture(event.pointerId)
		window?.addEventListener("pointermove", onMove)
		window?.addEventListener("pointerup", onUp)
		window?.addEventListener("pointercancel", onUp)
		draw()
	}
	box.addEventListener("pointerdown", press("move"))
	for (const { corner, handle } of handles)
		handle.addEventListener("pointerdown", press(`resize-${corner}`))

	draw()
	return {
		update: (next) => {
			props = next
			// A drag in progress keeps its own square until it is released.
			if (drag === null) crop = next.crop
			draw()
		},
		dispose: stopListening,
	}
})
