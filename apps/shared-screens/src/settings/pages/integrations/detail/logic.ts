/**
 * The integration page's pure parts: the OAuth callback's copy, the API key and T3 Code field rules, T3
 * Code's link status, and Maple's regions and links.
 */
import { T3CodeSharing } from "@hazel/domain/http"
import { IntegrationConnection } from "@hazel/domain/models"
import { BotId, UserId } from "@hazel/schema"
import { Schema } from "effect"

/** The integrations a workspace connects with a webhook per channel (configured in channel settings). */
export const WEBHOOK_INTEGRATIONS: ReadonlyArray<string> = ["openstatus", "railway", "rss", "maple"]

export const isProvider = Schema.is(IntegrationConnection.IntegrationProvider)

const OAUTH_ERRORS = new Map([
	["denied", "The sign-in was cancelled. Please try again."],
	["token_exchange_failed", "Could not authenticate with the provider. Please try again."],
	["account_info_failed", "Could not fetch your account information."],
	["db_error", "A database error occurred. Please try again."],
	["encryption_error", "A security error occurred. Please try again."],
	["invalid_state", "The connection request expired. Please try again."],
	["not_allowed", "Only admins and owners can connect this for the organization."],
	["installation_in_use", "This GitHub installation is already connected to another organization."],
	[
		"installation_unchanged",
		"GitHub reported no change to this installation. Change its repository selection on GitHub or reinstall it, then connect again.",
	],
])

/** `getErrorMessageFromCode`: the OAuth callback's `error_code` in the page's words. */
export const errorMessageFromCode = (errorCode: string | null): string =>
	(errorCode === null ? undefined : OAUTH_ERRORS.get(errorCode)) ??
	"An unexpected error occurred. Please try again."

const isBlank = (value: string) => value.trim() === ""

/** A full `http(s)` URL, as the base URL field asks for. */
const isUrl = (value: string) => {
	try {
		const url = new URL(value)
		return url.protocol === "https:" || url.protocol === "http:"
	} catch {
		return false
	}
}

/** Why the bearer token is refused, or null. */
export const apiTokenError = (value: string): string | null =>
	isBlank(value) ? "Bearer token is required" : null

/** Why the base URL is refused, or null (the submit trims, so the check does too). */
export const apiBaseUrlError = (value: string): string | null =>
	isBlank(value)
		? "Base URL is required"
		: isUrl(value.trim())
			? null
			: "Enter a full URL starting with https://"

/** The T3 Code environment address: required; the server checks the rest and its message shows inline. */
export const environmentUrlError = (value: string): string | null =>
	isBlank(value) ? "Environment address is required" : null

// T3 CODE

/** The member's T3 Code link (`T3CodeConnection`), with times as epoch milliseconds. */
export const T3CodeLink = Schema.Struct({
	environmentLabel: Schema.String,
	environmentUrl: Schema.String,
	status: IntegrationConnection.ConnectionStatus,
	expiresAtMs: Schema.NullOr(Schema.Finite),
	connectedAtMs: Schema.Finite,
	sharing: T3CodeSharing,
})
export type T3CodeLink = typeof T3CodeLink.Type

/** A member the owner may share their environment with. */
export const T3CodeMember = Schema.Struct({
	userId: UserId,
	name: Schema.String,
	email: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
})
export type T3CodeMember = typeof T3CodeMember.Type

const DAY_MS = 24 * 60 * 60 * 1000

/** T3 sign-ins last 30 days with no refresh: warn this close to the end. */
export const EXPIRY_WARNING_MS = 3 * DAY_MS

/** The link's status as of `nowMs`: an active link whose credential has lapsed reads as expired. */
export const effectiveStatus = (link: T3CodeLink, nowMs: number): T3CodeLink["status"] =>
	link.status === "active" && link.expiresAtMs !== null && link.expiresAtMs <= nowMs
		? "expired"
		: link.status

export const isExpiringSoon = (link: T3CodeLink, nowMs: number) =>
	effectiveStatus(link, nowMs) === "active" &&
	link.expiresAtMs !== null &&
	link.expiresAtMs - nowMs < EXPIRY_WARNING_MS

export const formatDate = (ms: number) =>
	new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })

/** The members matching the search (name or email); a blank search keeps them all. */
export const matchingMembers = (members: ReadonlyArray<T3CodeMember>, search: string) => {
	const query = search.trim().toLowerCase()
	return query === ""
		? members
		: members.filter(
				(member) =>
					member.name.toLowerCase().includes(query) || member.email.toLowerCase().includes(query),
			)
}

// MAPLE

/** Maple's bot in this workspace, and the Maple region that owns the install (`null`: not known). */
export const MapleInstall = Schema.Struct({
	/** The install the page shows: the shared bot's when it is there. */
	botId: BotId,
	region: Schema.NullOr(Schema.String),
	/** Every Maple bot installed here (the shared one and the old EU one): Remove takes them all. */
	botIds: Schema.Array(BotId),
})
export type MapleInstall = typeof MapleInstall.Type

const MAPLE_APPS = {
	us: "https://app.maple.dev",
	eu: "https://app.eu.maple.dev",
} as const

export type MapleRegion = keyof typeof MAPLE_APPS

/** The Maple region an install belongs to, when it says (`null`: before regions, or the default). */
export const regionOf = (install: MapleInstall): MapleRegion | null =>
	install.region === "eu" ? "eu" : install.region === null ? null : "us"

/** Maple's integrations page, opened on its Hazel entry, where the bot is installed. */
export const mapleIntegrationUrl = (region: MapleRegion): string =>
	`${MAPLE_APPS[region]}/integrations?integration=chat-hazel`

/** Maple's alert routing, where a Hazel channel is added as a destination once the bot is in. */
export const mapleAlertsUrl = (region: MapleRegion): string => `${MAPLE_APPS[region]}/alerts?tab=routing`

/**
 * The install the page shows, from the workspace's installations: in `mapleBotIds` order, so the bot
 * every region shares wins over the old EU one.
 */
export const mapleInstallOf = (
	mapleBotIds: ReadonlyArray<string>,
	rows: ReadonlyArray<{ readonly botId: BotId; readonly region: string | null }>,
): MapleInstall | null => {
	const installed = mapleBotIds.flatMap((botId) => rows.filter((row) => row.botId === botId))
	const row = installed[0]
	return row === undefined
		? null
		: { botId: row.botId, region: row.region, botIds: installed.map((each) => each.botId) }
}
