// @vitest-environment jsdom
import { Effect, Schema } from "effect"
import { afterEach, describe, expect, test } from "vitest"
import { AppRequest } from "@hazel/shared-screens/app/requests"
import { callsOf, namesOf, shellBoot, shellBootReturn, contextOf } from "../test/root-fixtures"
import {
	applyTheme,
	defaultCustomization,
	defaultThemePreference,
	ThemeCustomization,
	type ThemePreference,
} from "../theme"
import { update } from "./logic"
import { AppMessage } from "./message"

/** The shell owns the theme: it applies it at boot, follows the system, and persists a choice. */

const ocean = Schema.decodeSync(ThemeCustomization)({
	primary: "#0EA5E9",
	grayPalette: "gray-cool",
	radius: "round",
})

const boot = (themePreference: ThemePreference = defaultThemePreference()) =>
	shellBootReturn("/sign-in", { themePreference })

/** A page or the palette asked for `preference`. */
const requestTheme = (preference: ThemePreference) =>
	update(
		shellBoot("/sign-in"),
		AppMessage.ReceivedAppRequest({ request: AppRequest.SetTheme({ preference }) }),
	)

describe("root theme", () => {
	test("boot applies the stored preference before anything else", () => {
		const booted = boot({ mode: "dark", customization: ocean })
		expect(callsOf(booted.commands)[0]).toEqual({
			name: "ApplyTheme",
			args: { resolved: "dark", customization: ocean },
		})
		const context = contextOf(booted.model)
		expect({ ...context.themePreference, resolved: context.resolvedTheme }).toEqual({
			mode: "dark",
			customization: ocean,
			resolved: "dark",
		})
	})

	test("a system change re-applies only while the mode follows the system", () => {
		const following = update(boot().model, AppMessage.ChangedSystemTheme({ theme: "dark" }))
		expect(callsOf(following.commands)).toEqual([
			{ name: "ApplyTheme", args: { resolved: "dark", customization: defaultCustomization() } },
		])
		expect(contextOf(following.model).resolvedTheme).toBe("dark")

		const fixed = update(
			boot({ mode: "light", customization: ocean }).model,
			AppMessage.ChangedSystemTheme({ theme: "dark" }),
		)
		expect(fixed.commands).toEqual([])
		expect(contextOf(fixed.model).resolvedTheme).toBe("light")
	})

	test("RequestedTheme applies, persists and shares the choice", () => {
		const preference = { mode: "dark" as const, customization: ocean }
		const result = requestTheme(preference)
		expect(callsOf(result.commands)).toEqual([
			{ name: "ApplyTheme", args: { resolved: "dark", customization: ocean } },
			{ name: "SaveThemePreference", args: { preference } },
		])
		const context = contextOf(result.model)
		expect({ ...context.themePreference, resolved: context.resolvedTheme }).toEqual({
			...preference,
			resolved: "dark",
		})
	})

	test("re-requesting the same theme only persists it", () => {
		expect(namesOf(requestTheme(defaultThemePreference()).commands)).toEqual(["SaveThemePreference"])
	})
})

describe("the browser chrome's colour", () => {
	/** `index.html`'s two metas, one per system theme. */
	const metas = () => {
		document.head.innerHTML =
			'<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff" />' +
			'<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#131313" />'
		return [...document.head.querySelectorAll("meta")].map((meta) => () => meta.content)
	}
	const apply = (resolved: "light" | "dark") => Effect.runSync(applyTheme(resolved, defaultCustomization()))

	afterEach(() => {
		document.head.innerHTML = ""
		document.body.removeAttribute("style")
		document.documentElement.className = ""
	})

	test("applying a theme writes the page's colour to every theme-color meta", () => {
		const [light, dark] = metas()
		// The stylesheet's `body { background-color: var(--bg) }`, as the applied theme resolves it.
		document.body.style.backgroundColor = "rgb(19, 19, 22)"
		apply("dark")
		expect([light?.(), dark?.()]).toEqual(["rgb(19, 19, 22)", "rgb(19, 19, 22)"])
		expect(document.documentElement.classList.contains("dark")).toBe(true)

		// The app's theme, not the system's: both follow a light pick on a dark system too.
		document.body.style.backgroundColor = "rgb(255, 255, 255)"
		apply("light")
		expect([light?.(), dark?.()]).toEqual(["rgb(255, 255, 255)", "rgb(255, 255, 255)"])
	})

	test("before the styles have loaded the page has no colour, and the defaults stay", () => {
		const [light, dark] = metas()
		apply("dark")
		expect([light?.(), dark?.()]).toEqual(["#ffffff", "#131313"])
	})
})
