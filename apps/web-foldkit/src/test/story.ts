// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * Story tests for the shell's pure reducers (`(model, message) => { model, commands }`): send
 * messages, check the Model, and check and resolve the Commands still pending, by name and args.
 */
import { Command as UiCommand } from "@effect/ui"
import { expect } from "vitest"

interface Issued {
	readonly name: string
	readonly args?: unknown
}

interface State<M> {
	readonly model: M
	readonly pending: ReadonlyArray<Issued>
}

type Update<M, Msg> = (
	model: M,
	message: Msg,
) => { readonly model: M; readonly commands?: ReadonlyArray<Issued> }

type Step<M, Msg> = (state: State<M>, update: Update<M, Msg>) => State<M>

const asCall = (command: Issued) => ({ name: command.name, args: command.args })

/** Runs the steps in order from an empty start (a `given` comes first). */
export const story = <M, Msg>(update: Update<M, Msg>, ...steps: ReadonlyArray<Step<M, Msg>>): M =>
	steps.reduce<State<M>>((state, step) => step(state, update), { model: undefined as never, pending: [] })
		.model

export const given =
	<M, Msg>(model: M): Step<M, Msg> =>
	() => ({ model, pending: [] })

export const message =
	<M, Msg>(sent: Msg): Step<M, Msg> =>
	(state, update) => {
		const next = update(state.model, sent)
		return { model: next.model, pending: [...state.pending, ...(next.commands ?? [])] }
	}

export const model =
	<M, Msg>(check: (model: M) => void): Step<M, Msg> =>
	(state) => {
		check(state.model)
		return state
	}

/** What a definition's Commands are called once issued. */
type Definition = Parameters<typeof UiCommand.nameOf>[0]

export const Command = {
	expectNone:
		<M, Msg>(): Step<M, Msg> =>
		(state) => {
			expect(state.pending.map(asCall)).toEqual([])
			return state
		},
	/** Exactly these are pending, in order. */
	expectExact:
		<M, Msg>(...commands: ReadonlyArray<Issued>): Step<M, Msg> =>
		(state) => {
			expect(state.pending.map(asCall)).toEqual(commands.map(asCall))
			return state
		},
	/** The first pending Command of `definition` answers `result`. */
	resolve:
		<M, Msg>(definition: Definition, result: Msg): Step<M, Msg> =>
		(state, update) => {
			const name = UiCommand.nameOf(definition)
			const index = state.pending.findIndex((command) => command.name === name)
			expect(index, `a pending ${name}`).toBeGreaterThanOrEqual(0)
			const pending = state.pending.filter((_, at) => at !== index)
			const next = update(state.model, result)
			return { model: next.model, pending: [...pending, ...(next.commands ?? [])] }
		},
	/** The first pending Command of `definition` finished with nothing to say. */
	complete:
		<M, Msg>(definition: Definition): Step<M, Msg> =>
		(state) => {
			const name = UiCommand.nameOf(definition)
			const index = state.pending.findIndex((command) => command.name === name)
			expect(index, `a pending ${name}`).toBeGreaterThanOrEqual(0)
			return { ...state, pending: state.pending.filter((_, at) => at !== index) }
		},
}
