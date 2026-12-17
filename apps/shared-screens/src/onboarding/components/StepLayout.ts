/**
 * What every onboarding step draws: its heading and the line under it, its own rows, and the Back
 * and Continue row. The shell's `screen` is a `flow`, so the frame's free space lies between the
 * rows and the last row: Back and Continue end every step at the same place, however much it asks.
 */
import type { Tessera } from "@hazel/ui/vocabulary/index"

export interface HeaderOptions {
	readonly title: string
	readonly description: string
}

/** The step's heading over its description. */
export const StepHeader = <Msg>(h: Tessera.H<Msg>, options: HeaderOptions) =>
	h.stack
		.key("header")
		.density("compact")
		.children(
			h.heading.level("1").children(options.title),
			h.text.tone("muted").children(options.description),
		)

export interface NavigationOptions<Msg> {
	readonly onContinue: Msg
	/** `null` leaves Back out (the first step). */
	readonly onBack: Msg | null
	readonly continueLabel?: string
	readonly canContinue?: boolean
	readonly isLoading?: boolean
}

/**
 * Back at the start, Continue at the end; both wait while the step's request runs. On a long step
 * the row stays at the window's bottom (`pinned`).
 */
export const StepNavigation = <Msg>(h: Tessera.H<Msg>, options: NavigationOptions<Msg>) => {
	const isLoading = options.isLoading ?? false
	return h.stack
		.key("navigation")
		.axis("horizontal")
		.align("center")
		.pinned()
		.children(
			options.onBack === null
				? null
				: h.button
						.label("Back")
						.icon("arrow-left")
						.variant("ghost")
						.disabled(isLoading)
						.on("press", options.onBack),
			h.spacer,
			h.button
				.label(options.continueLabel ?? "Continue")
				.loading(isLoading)
				.disabled(!(options.canContinue ?? true) || isLoading)
				.on("press", options.onContinue),
		)
}

export interface FrameOptions<Msg> {
	/** The step's own key: a step entered is a new frame, which plays its enter motion. */
	readonly key: string
	readonly header: HeaderOptions
	/** `null`: a step with no row of its own (it moves on by itself). */
	readonly navigation: NavigationOptions<Msg> | null
}

/**
 * A step: the heading and `rows` enter together, then the free space, then Back and Continue,
 * which stay where they are from step to step.
 */
export const StepFrame = <Msg>(
	h: Tessera.H<Msg>,
	options: FrameOptions<Msg>,
	...rows: ReadonlyArray<unknown>
) =>
	h.stack.key(options.key).children(
		h.stack
			.key("rows")
			.density("relaxed")
			.entering()
			// A step's rows are typed as plain view content; the stack takes them as its hazel children.
			.children(StepHeader(h, options.header), ...(rows as Array<never>)),
		h.spacer,
		options.navigation === null ? null : StepNavigation(h, options.navigation),
	)
