/**
 * The session's parts under the web's names: the shared `Session`'s (`@hazel/shared-screens/app/session`),
 * which the phone reads too.
 */
import { SessionMember, SessionOrganization, SessionUser } from "@hazel/shared-screens/app/session"
import { Schema } from "effect"

export const CurrentUser = SessionUser
export type CurrentUser = SessionUser
export const Organization = SessionOrganization
export type Organization = SessionOrganization
export const Member = SessionMember
export type Member = SessionMember

/** Whether the API has a Hazel session for this browser (`app/auth.ts`). */
export const Auth = Schema.Literals(["Loading", "SignedIn", "SignedOut"])
export type Auth = typeof Auth.Type

export const displayNameOf = (user: CurrentUser) =>
	user.firstName && user.lastName ? `${user.firstName} ${user.lastName}` : user.email || "User"
