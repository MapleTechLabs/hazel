import { hazelSystem, hazelVocabularyEnums } from "@mapletechlabs/tessera/ui/hazel"
import { extendSystem, linkSheets, StyleProgram } from "@mapletechlabs/tessera/style"
import { buttonOverride } from "./recipes/button.ts"
import { callStageOverride, callTileOverride, callVideo } from "./recipes/call.ts"
import { composerOverride } from "./recipes/composer.ts"
import { messageOverride } from "./recipes/message.ts"
import { brandPanel } from "./recipes/brand-panel.ts"
import { gifPicker, gifRetryRole } from "./recipes/gif-picker.ts"
import { shortcutRecorder, shortcutCapRole } from "./recipes/shortcut-recorder.ts"
import { htmlRender } from "./recipes/html-render.ts"
import { mediaSurface } from "./recipes/media.ts"

export { hazelVocabularyEnums }

export const hazelAppSystem = extendSystem(hazelSystem, {
	name: "tessera",
	configure: () => ({
		overrides: [buttonOverride, callTileOverride, callStageOverride, composerOverride, messageOverride],
		recipes: [
			brandPanel,
			gifPicker,
			callVideo,
			shortcutRecorder,
			htmlRender,
			gifRetryRole,
			shortcutCapRole,
		],
		surfaces: [mediaSurface],
	}),
})

/** Both emitters use the same validated styles, surface overrides and motion bindings. */
export const hazelSheets = linkSheets(hazelAppSystem)

/** Composable `StyleProgram` layer providing Hazel's linked style sheets to emitters and consumers. */
export const hazelStyleProgram = StyleProgram.layer(hazelAppSystem)
