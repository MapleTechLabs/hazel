/// <reference types="vite/client" />
import { primitives } from "@mapletechlabs/tessera/ui/web/defaults"
import { webIconsLayer } from "@mapletechlabs/tessera/ui/web/icons"
import { makeRegistryResult, type WebPrimitive, WebPrimitives } from "@mapletechlabs/tessera/web/primitives"
import { Layer, Result } from "effect"
import { type WebExtensionBinding, webExtensionsLayer } from "./extensions.ts"
import { iconSvgs } from "./icons.generated.ts"

export type { Events, Primitive } from "./primitives/define.ts"
export { WebPrimitives }

// Load Hazel's product renderers and extension bindings alongside the shared set.
const modules = import.meta.glob<{
	readonly primitive?: WebPrimitive
	readonly extension?: WebExtensionBinding
}>("./primitives/*/*.ts", {
	eager: true,
})

export const hazelPrimitives: ReadonlyArray<WebPrimitive> = [
	...primitives,
	...Object.values(modules).flatMap(({ primitive }) => (primitive ? [primitive] : [])),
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
