/** Locators the auth pages' scene tests share: a vocabulary element by a prop, or a text by its words. */
import { Locator } from "@effect/ui/testing"

export const byProp = (tag: string, name: string, value: string): Locator.Locator =>
	Locator.make(`<ts:${tag} ${name}=${JSON.stringify(value)}>`, (root) =>
		Locator.all(root, Locator.tag(`ts:${tag}`)).filter((node) => node.props?.[name] === value),
	)

export const button = (label: string) => byProp("button", "label", label)
export const link = (label: string) => byProp("link", "label", label)
export const screenTitled = (title: string) => byProp("screen", "title", title)
export const field = (label: string) => byProp("textField", "label", label)

export const textOf = (value: string): Locator.Locator =>
	Locator.make(`<ts:text>${value}</ts:text>`, (root) =>
		Locator.all(root, Locator.tag("ts:text")).filter((node) => Locator.textOf(node) === value),
	)
