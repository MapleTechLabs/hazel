import { WebHost, type WebHostLayerOutput, type WebHostOptions } from "@mapletechlabs/tessera/web/host"
import { Layer } from "effect"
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

export const layer = (
	options?: HazelWebHostOptions,
): Layer.Layer<WebHostLayerOutput, DuplicateWebExtensionError | MissingWebExtensionsError> =>
	WebHost.layer(options).pipe(
		Layer.provide(
			Layer.mergeAll(
				hazelPrimitivesLayer,
				hazelIconsLayer(),
				hazelExtensionsLayer(options?.extensions),
			),
		),
	)
