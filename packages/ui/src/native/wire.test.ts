/// <reference types="vite/client" />
import { describe, expect, it } from "@effect/vitest"
import { Effect, Result } from "effect"
import { Tree } from "./tree.ts"
import {
	decodeBatch,
	decodeInbound,
	describeInbound,
	describeOp,
	WIRE_VERSION,
	WireError,
} from "@mapletechlabs/tessera/native/wire"

/** C2: every golden decodes to its canonical ops and applies to its tree. Swift checks the same files. */
const files = import.meta.glob<unknown>("./__goldens__/*.json", { eager: true, import: "default" })
const read = (file: string) => files[`./__goldens__/${file}`]
const streams = Object.keys(files)
	.map((path) => path.slice("./__goldens__/".length))
	.filter((file) => file !== "rejects.json")

interface Step {
	readonly batch: unknown
	readonly ops: ReadonlyArray<string>
	readonly tree: ReadonlyArray<string>
	readonly count: number
	readonly detached: ReadonlyArray<number>
}

describe("wire goldens", () => {
	for (const file of streams) {
		it.effect(`${file} decodes and applies as recorded`, () =>
			Effect.gen(function* () {
				const golden = read(file) as {
					steps: ReadonlyArray<Step>
					inbound?: ReadonlyArray<{ message: unknown; decoded: string }>
				}
				const tree = new Tree()
				for (const step of golden.steps) {
					// From the file's bytes, as Swift reads them.
					const batch = yield* decodeBatch(
						JSON.parse(
							new TextDecoder().decode(new TextEncoder().encode(JSON.stringify(step.batch))),
						),
					)
					expect(batch.ops.map(describeOp)).toEqual(step.ops)
					yield* tree.apply(batch)
					expect(tree.outline()).toEqual(step.tree)
					expect(tree.count).toBe(step.count)
					expect([...tree.detached].sort()).toEqual(step.detached)
				}
				for (const { message, decoded } of golden.inbound ?? [])
					expect(describeInbound(yield* decodeInbound(message))).toBe(decoded)
			}),
		)
	}

	it.effect("refuses what Swift refuses", () =>
		Effect.gen(function* () {
			const { rejects } = read("rejects.json") as {
				rejects: ReadonlyArray<{ batch: { readonly v: number }; error: string }>
			}
			for (const { batch, error } of rejects) {
				// Only the version's own cases may differ in it, or they all fail for that reason alone.
				expect(batch.v === WIRE_VERSION).toBe(error !== "unsupportedVersion")
				const result = yield* Effect.result(decodeBatch(batch))
				expect(Result.isFailure(result)).toBe(true)
				if (Result.isFailure(result)) expect(result.failure).toBeInstanceOf(WireError)
			}
		}),
	)

	it.effect("rejects a batch out of sequence", () =>
		Effect.gen(function* () {
			const result = yield* Effect.result(new Tree().apply({ v: WIRE_VERSION, seq: 2, ops: [] }))
			expect(Result.isFailure(result)).toBe(true)
			if (Result.isFailure(result)) expect(result.failure.message).toMatch(/out of order/)
		}),
	)
})
