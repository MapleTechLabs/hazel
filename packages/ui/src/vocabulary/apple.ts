/** What only the iPhone app draws. The web leaves it alone. */
import { annotation } from "@mapletechlabs/tessera"
import { Schema } from "effect"

/** A screen's title in the system's bar: large until its content scrolls, or in the middle. */
export const NavigationTitle = annotation(
	"apple.navigationTitle",
	["screen"],
	Schema.Literals(["large", "inline"]),
)
