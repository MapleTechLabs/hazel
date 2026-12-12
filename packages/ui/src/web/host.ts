import { makeWebHost } from "@mapletechlabs/tessera/web/host"
import { registry } from "./primitives.ts"

export const { wrapHost, layer } = makeWebHost(registry)
