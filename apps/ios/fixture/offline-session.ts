import * as CurrentUser from "../../../packages/domain/src/current-user"
import { adaUserId } from "./snapshot"

/** The fixture's signed-in user: Ada, the fixture org's owner. */
export const currentUser = new CurrentUser.Schema({
	id: adaUserId,
	role: "owner",
	firstName: "Ada",
	lastName: "Lovelace",
	email: "ada@hazel.test",
	isOnboarded: true,
	timezone: "Europe/London",
	settings: null,
})
