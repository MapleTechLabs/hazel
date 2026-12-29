import { primitives, type AnyExtension, type Platform } from "@mapletechlabs/tessera"
import { NativeCapabilities, NativeHost } from "@mapletechlabs/tessera/native/host"
import { type Batch } from "@mapletechlabs/tessera/native/wire"
import { Layer, Result } from "effect"
import { tags } from "../vocabulary/spec.ts"
import { linkResult, MissingHostBindingError, requirements, type Profile } from "./capabilities.ts"

export {
	NativeCapabilities,
	NativeHost,
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- upstream @mapletechlabs/tessera type re-export
	type NativeHostShape,
	type NativeNode,
	NativeTestHarness,
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- upstream @mapletechlabs/tessera type re-export
	type NativeTestHarnessShape,
	NativeTransport,
	nativeBatchesTotal,
	nativeInvalidEventsTotal,
	nativeResyncsTotal,
} from "@mapletechlabs/tessera/native/host"
export { type Json, WIRE_VERSION } from "@mapletechlabs/tessera/native/wire"
export * from "./capabilities.ts"

export interface HazelNativeHostOptions {
	readonly profile?: Profile
	readonly extensions?: ReadonlyArray<AnyExtension>
	readonly installedExtensions?: {
		readonly platform: Platform
		readonly providers: Readonly<Record<string, readonly string[]>>
	}
}

const capabilitiesOptions = (options: HazelNativeHostOptions = {}) => {
	const result: Parameters<typeof NativeCapabilities.layer>[0] = {
		definitions: { ...primitives, ...tags },
		extensions: options.extensions ?? [],
		validateNode(node: import("@mapletechlabs/tessera/native/host").NativeNode) {
			if (options.profile) return linkResult(options.profile, requirements(node))
			if (node.tag === "ts:textField" && node.sent.get("secret")?.value === true) {
				return Result.fail(new MissingHostBindingError({ features: ["textField.secret"] }))
			}
			return Result.void
		},
	}
	if (options.installedExtensions && options.profile) {
		return {
			...result,
			installedExtensions: options.installedExtensions,
			supportsRevealRow: options.profile["list.scrollTo"],
		}
	}
	if (options.installedExtensions) {
		return {
			...result,
			installedExtensions: options.installedExtensions,
		}
	}
	if (options.profile) {
		return {
			...result,
			supportsRevealRow: options.profile["list.scrollTo"],
		}
	}
	return result
}

/** Capabilities layer bound to Hazel UI's full vocabulary schemas and product obligations. */
export const hazelCapabilitiesLayer = (options: HazelNativeHostOptions = {}) =>
	NativeCapabilities.layer(capabilitiesOptions(options))

/** Composable native host layer requiring `NativeTransport` and providing `NativeHost | Renderer | ElementCommands`. */
export const nativeHostLayer = (options: HazelNativeHostOptions = {}) =>
	NativeHost.layer.pipe(Layer.provide(hazelCapabilitiesLayer(options)))

/** Deterministic test layer for Hazel UI native hosts with `Tree` verification. */
export const nativeHostTestLayer = (
	options: HazelNativeHostOptions & {
		readonly applyToTree?: boolean
		readonly onBatch?: (batch: Batch) => void
	} = {},
) => NativeHost.layerTest({ ...capabilitiesOptions(options), ...options })
