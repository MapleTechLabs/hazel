/**
 * The time zone step's data (today's `timezone-selection-step.tsx`): the curated cities, the UTC
 * offsets the ribbon offers, the search across every zone, and each zone's offset and local time at
 * a given clock, so the step's view stays pure.
 */
import { Option } from "effect"
import { getAllTimezoneCities, type TimezoneCity } from "../../lib/utils/timezone"

export type { TimezoneCity }

export const CITIES: ReadonlyArray<TimezoneCity> = [
	// Americas & Pacific
	{ name: "Pago Pago", timezone: "Pacific/Pago_Pago", offset: -11, country: "American Samoa" },
	{ name: "Honolulu", timezone: "Pacific/Honolulu", offset: -10, country: "USA" },
	{ name: "Anchorage", timezone: "America/Anchorage", offset: -9, country: "USA" },
	{ name: "Los Angeles", timezone: "America/Los_Angeles", offset: -8, country: "USA" },
	{ name: "Denver", timezone: "America/Denver", offset: -7, country: "USA" },
	{ name: "Chicago", timezone: "America/Chicago", offset: -6, country: "USA" },
	{ name: "New York", timezone: "America/New_York", offset: -5, country: "USA" },
	{ name: "Santiago", timezone: "America/Santiago", offset: -4, country: "Chile" },
	{ name: "São Paulo", timezone: "America/Sao_Paulo", offset: -3, country: "Brazil" },
	{ name: "Buenos Aires", timezone: "America/Argentina/Buenos_Aires", offset: -3, country: "Argentina" },
	{ name: "Toronto", timezone: "America/Toronto", offset: -5, country: "Canada" },
	{ name: "Mexico City", timezone: "America/Mexico_City", offset: -6, country: "Mexico" },
	// Europe & Atlantic
	{ name: "Azores", timezone: "Atlantic/Azores", offset: -1, country: "Portugal" },
	{ name: "London", timezone: "Europe/London", offset: 0, country: "UK" },
	{ name: "Paris", timezone: "Europe/Paris", offset: 1, country: "France" },
	{ name: "Berlin", timezone: "Europe/Berlin", offset: 1, country: "Germany" },
	{ name: "Amsterdam", timezone: "Europe/Amsterdam", offset: 1, country: "Netherlands" },
	{ name: "Moscow", timezone: "Europe/Moscow", offset: 3, country: "Russia" },
	{ name: "Istanbul", timezone: "Europe/Istanbul", offset: 3, country: "Turkey" },
	// Africa & Middle East
	{ name: "Cairo", timezone: "Africa/Cairo", offset: 2, country: "Egypt" },
	{ name: "Dubai", timezone: "Asia/Dubai", offset: 4, country: "UAE" },
	{ name: "Lagos", timezone: "Africa/Lagos", offset: 1, country: "Nigeria" },
	{ name: "Johannesburg", timezone: "Africa/Johannesburg", offset: 2, country: "South Africa" },
	// Asia
	{ name: "Karachi", timezone: "Asia/Karachi", offset: 5, country: "Pakistan" },
	{ name: "Mumbai", timezone: "Asia/Kolkata", offset: 5.5, country: "India" },
	{ name: "Dhaka", timezone: "Asia/Dhaka", offset: 6, country: "Bangladesh" },
	{ name: "Bangkok", timezone: "Asia/Bangkok", offset: 7, country: "Thailand" },
	{ name: "Singapore", timezone: "Asia/Singapore", offset: 8, country: "Singapore" },
	{ name: "Hong Kong", timezone: "Asia/Hong_Kong", offset: 8, country: "China" },
	{ name: "Tokyo", timezone: "Asia/Tokyo", offset: 9, country: "Japan" },
	{ name: "Seoul", timezone: "Asia/Seoul", offset: 9, country: "South Korea" },
	// Oceania & Pacific
	{ name: "Brisbane", timezone: "Australia/Brisbane", offset: 10, country: "Australia" },
	{ name: "Sydney", timezone: "Australia/Sydney", offset: 11, country: "Australia" },
	{ name: "Fiji", timezone: "Pacific/Fiji", offset: 12, country: "Fiji" },
	{ name: "Auckland", timezone: "Pacific/Auckland", offset: 12, country: "New Zealand" },
]

/** `time-ribbon.tsx`: the offsets the ribbon offers, with their labels. */
export const UTC_OFFSETS: ReadonlyArray<{ readonly offset: number; readonly label: string }> = [
	...[-12, -11, -10, -9, -8, -7, -6, -5, -4, -3, -2, -1].map((offset) => ({
		offset,
		label: String(offset),
	})),
	{ offset: 0, label: "UTC" },
	...[1, 2, 3, 4, 5].map((offset) => ({ offset, label: `+${offset}` })),
	{ offset: 5.5, label: "+5:30" },
	...[6, 7, 8, 9, 10, 11, 12].map((offset) => ({ offset, label: `+${offset}` })),
]

const wallClockAt = Option.liftThrowable((timezone: string, nowMs: number) =>
	new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		hourCycle: "h23",
	}).formatToParts(new Date(nowMs)),
)

const MINUTE_MS = 60_000

/**
 * Hours ahead of UTC at `nowMs`; an unknown zone reads as UTC. The date counts: by the hour alone
 * UTC+13 and UTC-11 look the same.
 */
export const offsetAt = (timezone: string, nowMs: number): number =>
	Option.match(wallClockAt(timezone, nowMs), {
		onNone: () => 0,
		onSome: (parts) => {
			const part = (type: string) => Number.parseInt(parts.find((p) => p.type === type)?.value || "0")
			const wallMs = Date.UTC(
				part("year"),
				part("month") - 1,
				part("day"),
				part("hour"),
				part("minute"),
			)
			return (wallMs / MINUTE_MS - Math.floor(nowMs / MINUTE_MS)) / 60
		},
	})

/** `timezoneToCity` with the offset at `nowMs`. */
const zoneToCity = (timezone: string, nowMs: number): TimezoneCity => {
	const parts = timezone.split("/")
	return {
		name: (parts[parts.length - 1] || timezone).replace(/_/g, " "),
		timezone,
		offset: offsetAt(timezone, nowMs),
		country: parts[0]?.replace(/_/g, " ") || "",
	}
}

export const cityFor = (timezone: string, nowMs: number): TimezoneCity =>
	CITIES.find((city) => city.timezone === timezone) ?? zoneToCity(timezone, nowMs)

/** `filteredCities`: curated cities (the detected one first) or up to 30 matches across every zone. */
export const filterCities = (
	query: string,
	detectedTimezone: string,
	nowMs: number,
): ReadonlyArray<TimezoneCity> => {
	const normalized = query.toLowerCase().trim()
	if (!normalized) {
		const detected = cityFor(detectedTimezone, nowMs)
		return CITIES.some((city) => city.timezone === detected.timezone) ? CITIES : [detected, ...CITIES]
	}
	return getAllTimezoneCities()
		.filter(
			(city) =>
				city.name.toLowerCase().includes(normalized) ||
				city.country.toLowerCase().includes(normalized) ||
				city.timezone.toLowerCase().includes(normalized),
		)
		.sort((a, b) => {
			if (a.timezone === detectedTimezone) return -1
			if (b.timezone === detectedTimezone) return 1
			return a.name.localeCompare(b.name)
		})
		.slice(0, 30)
		.map((city) => ({ ...city, offset: offsetAt(city.timezone, nowMs) }))
}

/** The city card's clock: "09:41 AM" at `timezone`; an unknown zone shows nothing. */
export const timeIn = (timezone: string, nowMs: number): string =>
	Option.getOrElse(
		Option.liftThrowable(() =>
			new Intl.DateTimeFormat("en-US", {
				timeZone: timezone,
				hour: "2-digit",
				minute: "2-digit",
				hour12: true,
			}).format(nowMs),
		)(),
		() => "",
	)

/** "UTC+5.5", "UTC-8", "UTC+0": the card's offset line. */
export const offsetLabel = (offset: number): string => `UTC${offset >= 0 ? "+" : ""}${offset}`
