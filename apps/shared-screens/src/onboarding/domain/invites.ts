/**
 * The invite step's rules (today's `onboarding/validation.ts`, from `invite-team-step.tsx`), read by
 * both the update (to block a send) and the view (to show why).
 */
import { plural } from "../../lib/format"

/** At most this many addresses at once. */
export const MAX_INVITES = 10

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const isFilled = (value: string) => value.trim().length > 0

/** A filled field that is not an address; an empty one is skipped, not an error. */
export const isInvalidEmail = (email: string): boolean => isFilled(email) && !EMAIL_PATTERN.test(email.trim())

/** The addresses a send would invite, trimmed. */
export const filledEmails = (emails: ReadonlyArray<string>): ReadonlyArray<string> =>
	emails.flatMap((email) => (isFilled(email) ? [email.trim()] : []))

/** At least one field holds an address (Continue then reads "Send invites"). */
export const hasSendableEmails = (emails: ReadonlyArray<string>): boolean =>
	emails.some((email) => isFilled(email) && !isInvalidEmail(email))

/** The toast after a send that reached at least one address. */
export const sentToast = (sent: number, failed: number) =>
	failed === 0
		? { intent: "success" as const, title: `Sent ${plural(sent, "invitation")}` }
		: {
				intent: "warning" as const,
				title: `Sent ${plural(sent - failed, "invitation")}, ${failed} failed`,
			}
