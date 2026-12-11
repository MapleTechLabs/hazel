/// <reference types="vite/client" />
import { primitives } from "@mapletechlabs/tessera/web/defaults"
import { registerIcons } from "@mapletechlabs/tessera/web/icons"
import { makeRegistry } from "@mapletechlabs/tessera/web/primitives"
import { iconSvgs } from "./icons.generated.ts"
import type { WebPrimitive } from "./primitives/define.ts"

export type { Events, Primitive } from "./primitives/define.ts"

registerIcons(iconSvgs)

// Load Hazel's product renderers and extension registrations alongside the shared set.
const modules = import.meta.glob<{ readonly primitive?: WebPrimitive }>("./primitives/*/*.ts", {
	eager: true,
})
export const registry = makeRegistry([
	...primitives,
	...Object.values(modules).flatMap(({ primitive }) => (primitive ? [primitive] : [])),
])
export const { create, primitiveOf, release, implemented, isImplemented } = registry
