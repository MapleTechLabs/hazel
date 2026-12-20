import { primitives, type AnyExtension, type Platform } from "@mapletechlabs/tessera"
import {
	NativeCapabilities,
	nativeCapabilitiesLayer,
	NativeHost,
	NativeTestHarness,
	NativeTransport,
} from "@mapletechlabs/tessera/native/host"
import { type Batch } from "@mapletechlabs/tessera/native/wire"
import { Layer, Result } from "effect"
import { tags, type TagKey } from "../vocabulary/spec.ts"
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
export * from "./capabilities.ts"

export interface HazelNativeHostOptions {
	readonly profile?: Profile
	readonly systemControls?: ReadonlyArray<TagKey>
	readonly extensions?: ReadonlyArray<AnyExtension>
	readonly installedExtensions?: {
		readonly platform: Platform
		readonly providers: Readonly<Record<string, readonly string[]>>
	}
}
export type TesseraUiNativeHostOptions = HazelNativeHostOptions

const capabilitiesOptions = (options: HazelNativeHostOptions = {}) => {
	const result: Parameters<typeof nativeCapabilitiesLayer>[0] = {
		definitions: { ...primitives, ...tags },
		systemControls: options.systemControls ?? [],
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
export const tesseraUiCapabilitiesLayer = (options: HazelNativeHostOptions = {}) =>
	nativeCapabilitiesLayer(capabilitiesOptions(options))

/** Composable native host layer requiring `NativeTransport` and providing `NativeHost | Renderer | Host`. */
export const nativeHostLayer = (options: HazelNativeHostOptions = {}) =>
	NativeHost.layer.pipe(Layer.provide(tesseraUiCapabilitiesLayer(options)))

/** Deterministic test layer for Hazel UI native hosts with `Tree` verification. */
export const nativeHostTestLayer = (
	options: HazelNativeHostOptions & {
		readonly applyToTree?: boolean
		readonly onBatch?: (batch: Batch) => void
	} = {},
) => NativeHost.testLayer({ ...capabilitiesOptions(options), ...options })
