// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Locator, Scene } from "@effect/ui/testing"
import { OrganizationId } from "@hazel/schema"
import { TextField } from "@hazel/ui/vocabulary/index"
import { describe, expect, test } from "vitest"
import {
	type CreatedWorkspace,
	CreateOrganization,
	CreateWorkspace,
	CreateWorkspaceEvents,
	CreateWorkspaceMessage,
	slugify,
} from "./CreateWorkspace"

/**
 * The create-workspace form: its fields, what it tells its host, and how a suggestion (the company
 * at the user's email domain) starts it without ever replacing what the user typed.
 */

/** What `organization.create` answers the form with. */
const ACME: CreatedWorkspace = {
	organizationId: OrganizationId.make("00000001-0000-4000-8000-0000000000a1"),
	name: "Acme",
	slug: "acme",
	logoUrl: null,
}

const byProp = (tag: string, name: string, value: unknown): Locator.Locator => ({
	description: `<hz:${tag} ${name}=${JSON.stringify(value)}>`,
	all: (root) => Locator.all(root, Locator.tag(`hz:${tag}`)).filter((node) => node.props?.[name] === value),
})
const button = (label: string) => byProp("button", "label", label)
const field = (label: string) => byProp("textField", "label", label)
const typed = (value: string) => ({ value, rev: 1, edit: 0 })

describe("create workspace form", () => {
	test("the URL follows the name until edited, and a blocked submit shows the field errors", () => {
		const s = Scene.start(CreateWorkspace, { shareHost: "hazel.sh" })
		s.fire(button("Create workspace"), "press").expectNone()
		expect(s.get(field("Workspace name")).props?.["error"]).toBe(
			"Enter a name with at least 2 characters",
		)
		s.fire(field("Workspace name"), "change", typed("Acme Corp!"))
		expect(s.get(field("Workspace URL")).props).toMatchObject({
			prefix: "hazel.sh/",
			value: { text: "acme-corp" },
		})
		expect(s.get(field("Workspace name")).props?.["error"]).toBeUndefined()
	})

	test("creates the workspace and says what it made; a taken URL says so on the field", () => {
		const s = Scene.start(CreateWorkspace, { shareHost: "hazel.sh" })
			.fire(field("Workspace name"), "change", typed("Acme"))
			.fire(button("Create workspace"), "press")
			.expectExact(CreateOrganization.make({ name: "Acme", slug: "acme", logoUrl: null }))
			.resolve(CreateOrganization, CreateWorkspaceMessage.FailedCreate({ reason: "SlugTaken" }))
		expect(s.get(field("Workspace URL")).props?.["error"]).toBe("That URL is taken. Try another.")
		s.fire(button("Create workspace"), "press")
			.expectExact(CreateOrganization.make({ name: "Acme", slug: "acme", logoUrl: null }))
			.resolve(CreateOrganization, CreateWorkspaceMessage.SucceededCreate({ workspace: ACME }))
			.emitted(CreateWorkspaceEvents.Created({ workspace: ACME }))
		expect(s.get(button("Create workspace")).props?.["loading"]).toBe(true)
	})

	test("in a flow it draws as a step: Back asks the host, and the create row is the step's", () => {
		Scene.start(CreateWorkspace, { shareHost: "hazel.sh", inFlow: true })
			.expect(Locator.text("Create your workspace"))
			.toExist()
			.fire(button("Back"), "press")
			.emitted(CreateWorkspaceEvents.RequestedBack())
	})

	test("a suggestion fills the blank name and URL, and offers the company's logo", () => {
		const northwind = {
			domain: "northwind.dev",
			name: "Northwind Labs",
			logoUrl: "https://media.context.dev/northwind/icon.png",
			employeeRange: null,
		}
		const s = Scene.start(CreateWorkspace, { shareHost: "hazel.sh", suggestion: northwind })
			.subscription(
				'suggestion:"Northwind Labs"',
				CreateWorkspaceMessage.ArrivedSuggestion({ name: "Northwind Labs" }),
			)
			.expect(byProp("item", "title", "Northwind Labs"))
			.toExist()
		expect(s.get(field("Workspace name")).props).toMatchObject({
			value: { text: "Northwind Labs" },
			description: "Suggested from northwind.dev. Change it if it's not right.",
		})
		expect(s.get(field("Workspace URL")).props).toMatchObject({ value: { text: "northwind-labs" } })
		s.fire(button("Create workspace"), "press").expectExact(
			CreateOrganization.make({
				name: "Northwind Labs",
				slug: "northwind-labs",
				logoUrl: northwind.logoUrl,
			}),
		)
	})

	test("a suggestion never replaces a typed name, and its logo can be removed", () => {
		const northwind = {
			domain: "northwind.dev",
			name: "Northwind Labs",
			logoUrl: "https://media.context.dev/northwind/icon.png",
			employeeRange: null,
		}
		// The suggestion arrives after the user has typed.
		const s = Scene.start(CreateWorkspace, { shareHost: "hazel.sh" })
			.fire(field("Workspace name"), "change", typed("Side project"))
			.props((props) => ({ ...props, suggestion: northwind }))
			.subscription(
				'suggestion:"Northwind Labs"',
				CreateWorkspaceMessage.ArrivedSuggestion({ name: "Northwind Labs" }),
			)
		expect(s.get(field("Workspace name")).props).toMatchObject({
			value: { text: "Side project" },
			description: "Your company or team's name.",
		})
		s.fire(button("Remove logo"), "press")
			.expect(byProp("item", "title", "Northwind Labs"))
			.toBeAbsent()
			.fire(button("Create workspace"), "press")
			.expectExact(
				CreateOrganization.make({ name: "Side project", slug: "side-project", logoUrl: null }),
			)
	})

	test("slugify", () => {
		expect(slugify("Acme Corp!")).toBe("acme-corp")
		expect(slugify("  Café  Déjà ")).toBe("cafe-deja")
		expect(TextField.empty.text).toBe("")
	})
})
