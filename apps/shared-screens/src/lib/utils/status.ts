import { Match } from "effect"

export type PresenceStatus = "online" | "away" | "busy" | "dnd" | "offline"

/**
 * Returns solid background class for status dot indicators
 */
export function getStatusDotColor(status?: PresenceStatus | string): string {
	return Match.value(status).pipe(
		Match.when("online", () => "bg-success"),
		Match.when(Match.is("away", "busy"), () => "bg-warning"),
		Match.when("dnd", () => "bg-danger"),
		// Hollow: a filled gray dot disappears against dark avatars and backgrounds.
		Match.orElse(() => "bg-bg inset-ring-2 inset-ring-muted-fg"),
	)
}

/**
 * Returns the Badge component intent for a given presence status
 */
type StatusBadgeIntent = "success" | "warning" | "danger" | "secondary"

export function getStatusBadgeIntent(status?: PresenceStatus | string): StatusBadgeIntent {
	return Match.value(status).pipe(
		Match.withReturnType<StatusBadgeIntent>(),
		Match.when("online", () => "success"),
		Match.when(Match.is("away", "busy"), () => "warning"),
		Match.when("dnd", () => "danger"),
		Match.orElse(() => "secondary"),
	)
}

/**
 * Returns formatted status label string
 */
export function getStatusLabel(status?: PresenceStatus | string): string {
	if (!status) return "Offline"
	if (status === "dnd") return "Do not disturb"
	return status.charAt(0).toUpperCase() + status.slice(1)
}

/**
 * Formats the status expiration time in a human-readable way
 */
export function formatStatusExpiration(
	expiresAt: Date | { epochMilliseconds: number } | null | undefined,
): string | null {
	if (!expiresAt) return null

	const now = new Date()
	const expiry = expiresAt instanceof Date ? expiresAt : new Date(expiresAt.epochMilliseconds)

	// If already expired, return null
	if (expiry <= now) return null

	const diffMs = expiry.getTime() - now.getTime()
	const diffMins = Math.round(diffMs / (1000 * 60))
	const diffHours = Math.round(diffMs / (1000 * 60 * 60))

	// Less than 1 hour - show minutes
	if (diffMins < 60) {
		return `${diffMins} min`
	}

	// Less than 24 hours - show time today
	if (diffHours < 24) {
		const timeStr = expiry.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
		// Check if it's today
		if (expiry.toDateString() === now.toDateString()) {
			return timeStr
		}
		return `tomorrow ${timeStr}`
	}

	// Otherwise show date
	const dateStr = expiry.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })
	return dateStr
}
