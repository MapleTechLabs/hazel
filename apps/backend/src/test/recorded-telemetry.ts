import { Cause, Exit, Layer, Logger, Tracer } from "effect"

/**
 * Everything the spans and log lines of a run carry, as the exporter writes them: attributes, and a
 * failed span's errors with their stacks and causes. Provide `layer`, then read `text()`.
 */
export const recordTelemetry = () => {
	const spans: Array<Tracer.NativeSpan> = []
	const lines: Array<string> = []
	const tracer = Tracer.make({
		span: (options) => {
			const span = new Tracer.NativeSpan(options)
			spans.push(span)
			return span
		},
	})
	const failureOf = (span: Tracer.NativeSpan) =>
		span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
			? Cause.prettyErrors(span.status.exit.cause, { includeCauseInStack: true }).map(
					(error) => `${error.name} ${error.message} ${error.stack}`,
				)
			: []
	const spanText = (span: Tracer.NativeSpan) =>
		[
			span.name,
			...[...span.attributes].map(([key, value]) => `${key}=${String(value)}`),
			...span.events.map((event) => JSON.stringify(event[2] ?? {})),
			...failureOf(span),
		].join("\n")
	return {
		spans,
		lines,
		text: () => [...spans.map(spanText), ...lines].join("\n"),
		layer: Layer.mergeAll(
			Layer.succeed(Tracer.Tracer, tracer),
			Logger.layer([Logger.map(Logger.formatJson, (line) => void lines.push(line))]),
		),
	}
}
