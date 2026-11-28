// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The time zone step's platform extensions (lane PA4), web only: `TimezoneGlobe` is today's globe
 * (`globe-visual.tsx`: the sky for the local hour of the offset shown, the sun or moon riding it,
 * twinkling stars) over the UTC offset ribbon (`time-ribbon.tsx`); `TimezoneCities` is the grid of
 * city cards (`city-card.tsx`: country, name, local time and offset, the picked and detected marks).
 * Hovering an offset or a city moves the globe, as today's. Elsewhere the globe is decoration (it
 * draws nothing) and the cities are a plain choice.
 */
import { extension, type H } from "@hazel/ui/vocabulary/Hazel"
import { Schema } from "effect"
import { offsetLabel } from "./domain/timezone"

export const TimezoneGlobeExtension = extension({
	name: "TimezoneGlobe",
	props: Schema.Struct({
		/** The clock the sky is drawn for. */
		nowMs: Schema.Finite,
		/** The offset the globe shows: the hovered one, else the picked city's. */
		activeOffset: Schema.Finite,
		/** The ribbon's picked offset (the picked city's), if any. */
		selectedOffset: Schema.NullOr(Schema.Finite),
	}),
	events: {
		pickOffset: Schema.Struct({ offset: Schema.Finite }),
		hoverOffset: Schema.Struct({ offset: Schema.NullOr(Schema.Finite) }),
	},
	platforms: ["web"],
})

export const CityCard = Schema.Struct({
	timezone: Schema.String,
	name: Schema.String,
	country: Schema.String,
	offset: Schema.Finite,
	/** The local time there, already formatted ("09:41 AM"). */
	time: Schema.String,
})
export type CityCard = typeof CityCard.Type

export const TimezoneCitiesExtension = extension({
	name: "TimezoneCities",
	props: Schema.Struct({
		cities: Schema.Array(CityCard),
		selected: Schema.NullOr(Schema.String),
		/** The browser's zone: its card says "Detected" until it is picked. */
		detected: Schema.String,
	}),
	events: {
		pick: Schema.Struct({ timezone: Schema.String }),
		hoverOffset: Schema.Struct({ offset: Schema.NullOr(Schema.Finite) }),
	},
	platforms: ["web"],
})

export interface TimezoneGlobeOptions<Msg> {
	readonly nowMs: number
	readonly activeOffset: number
	readonly selectedOffset: number | null
	readonly onPickOffset: (offset: number) => Msg
	readonly onHoverOffset: (offset: number | null) => Msg
}

/** The globe and the offset ribbon; elsewhere than the web, nothing (the cities pick the zone). */
export const TimezoneGlobe = <Msg>(h: H<Msg>, options: TimezoneGlobeOptions<Msg>) =>
	h
		.extension(TimezoneGlobeExtension, {
			nowMs: options.nowMs,
			activeOffset: options.activeOffset,
			selectedOffset: options.selectedOffset,
		})
		.on("pickOffset", ({ offset }) => options.onPickOffset(offset))
		.on("hoverOffset", ({ offset }) => options.onHoverOffset(offset))

export interface TimezoneCitiesOptions<Msg> {
	readonly cities: ReadonlyArray<CityCard>
	readonly selected: string | null
	readonly detected: string
	readonly onPick: (timezone: string) => Msg
	readonly onHoverOffset: (offset: number | null) => Msg
}

/** The city cards; elsewhere than the web, a plain choice of the cities. */
export const TimezoneCities = <Msg>(h: H<Msg>, options: TimezoneCitiesOptions<Msg>) =>
	h
		.extension(TimezoneCitiesExtension, {
			cities: options.cities,
			selected: options.selected,
			detected: options.detected,
		})
		.on("pick", ({ timezone }) => options.onPick(timezone))
		.on("hoverOffset", ({ offset }) => options.onHoverOffset(offset))
		.fallback(
			h.choiceGroup
				.label("Time zone")
				.labelHidden()
				.options(
					options.cities.map((city) => ({
						value: city.timezone,
						label: city.name,
						description: `${city.country} · ${city.time} · ${offsetLabel(city.offset)}`,
					})),
				)
				.selected(options.selected === null ? [] : [options.selected])
				.on("change", ({ selected }) => options.onPick(selected[0] ?? options.selected ?? "")),
		)
