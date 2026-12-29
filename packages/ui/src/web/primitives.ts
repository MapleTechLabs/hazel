/// <reference types="vite/client" />
import { primitivesWeb } from "@mapletechlabs/tessera/web/defaults"
import { makeRegistryResult, type WebPrimitive, WebPrimitives } from "@mapletechlabs/tessera/web/primitives"
import { Layer, Result } from "effect"
import { type WebExtensionBinding, webExtensionsLayer } from "./extensions.ts"
import { iconSvgs } from "./icons.generated.ts"
import { webIconsLayer } from "./icons.ts"

export type { Events, Primitive } from "./primitives/define.ts"
export { WebPrimitives }

// Each tag's renderer, and the extensions' own.
const modules = import.meta.glob<{
	readonly primitive?: WebPrimitive
	readonly extension?: WebExtensionBinding
}>("./primitives/*/*.ts", {
	eager: true,
})

const drawn = Object.values(modules).flatMap(({ primitive }) => (primitive ? [primitive] : []))

/** Tessera's own primitives, but for the ones Hazel draws itself. */
export const hazelPrimitives: ReadonlyArray<WebPrimitive> = [
	...primitivesWeb.filter(({ key }) => !drawn.some((own) => own.key === key)),
	...drawn,
]

export const hazelExtensions: ReadonlyArray<WebExtensionBinding> = Object.values(modules).flatMap(
	({ extension }) => (extension ? [extension] : []),
)

export const registry = Result.getOrThrow(makeRegistryResult(hazelPrimitives))
export const { create, primitiveOf, release, implemented, isImplemented } = registry

export const hazelPrimitivesLayer: Layer.Layer<never> = Layer.succeed(WebPrimitives, registry)

export const hazelIconsLayer = (options?: { readonly document?: Document }) =>
	webIconsLayer(iconSvgs, options)

export const hazelExtensionsLayer = (extra: ReadonlyArray<WebExtensionBinding> = []) =>
	webExtensionsLayer([...hazelExtensions, ...extra])
