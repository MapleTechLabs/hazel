/** SwiftUI hints for phone composition. Shared controls use Tessera.Presentation. */
import { Schema } from "effect"
import { annotation } from "./annotations.ts"

export { NavigationTitle, Symbol, ToolbarBackground } from "@mapletechlabs/tessera/ui/apple"

export const Detents = annotation(
	"apple.detents",
	["sheet", "dialog", "commandPalette"],
	Schema.NonEmptyArray(Schema.Literals(["medium", "large"])),
)
export const DragIndicator = annotation(
	"apple.dragIndicator",
	["sheet", "dialog", "commandPalette"],
	Schema.Literals(["automatic", "visible", "hidden"]),
)
