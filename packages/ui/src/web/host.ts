import { WebHost, type WebHostLayerOutput, type WebHostOptions } from "@mapletechlabs/tessera/web/host"
import { Layer } from "effect"
import { hazel } from "../style/hazel.ts"
import type {
	DuplicateWebExtensionError,
	MissingWebExtensionsError,
	WebExtensionBinding,
} from "./extensions.ts"
import { hazelExtensionsLayer, hazelIconsLayer, hazelPrimitivesLayer } from "./primitives.ts"

export { WebHost, type WebHostLayerOutput, type WebHostOptions }

export interface HazelWebHostOptions extends WebHostOptions {
	readonly extensions?: ReadonlyArray<WebExtensionBinding> | undefined
}

const isDevOrTest = (): boolean => {
	if (typeof process !== "undefined" && process.env?.NODE_ENV === "production") return false
	if (typeof import.meta !== "undefined" && (import.meta as { env?: { PROD?: boolean } }).env?.PROD) {
		return false
	}
	return true
}

/**
 * Hazel's web host layer. Defaults `designSystem` to strict `hazel` in development and test builds
 * so unbranded styles, foreign themes, and raw numeric primitive props are caught at runtime.
 * Pass `designSystem: undefined` explicitly to opt out (e.g. legacy conformance fixture galleries).
 */
export const layer = (
	options?: HazelWebHostOptions,
): Layer.Layer<WebHostLayerOutput, DuplicateWebExtensionError | MissingWebExtensionsError> => {
	const resolvedOptions: WebHostOptions = {
		...options,
		designSystem:
			options && "designSystem" in options ? options.designSystem : isDevOrTest() ? hazel : undefined,
	}
	return WebHost.layer(resolvedOptions).pipe(
		Layer.provide(
			Layer.mergeAll(
				hazelPrimitivesLayer,
				hazelIconsLayer(),
				hazelExtensionsLayer(options?.extensions),
			),
		),
	)
}
