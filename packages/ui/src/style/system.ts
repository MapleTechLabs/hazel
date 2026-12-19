import { hazelSystem, hazelVocabularyEnums } from "@mapletechlabs/tessera-sheets/hazel"
import { extendSystem, linkSheets } from "@mapletechlabs/tessera-sheets/style"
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
		overrides: [callTileOverride, callStageOverride, composerOverride, messageOverride],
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
