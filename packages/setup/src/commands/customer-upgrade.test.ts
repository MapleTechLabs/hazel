/**
 * `customer-upgrade` as a process, in a throwaway clone: a copy of this package beside a git history
 * of two releases, with every request answered by a preloaded `fetch`.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"

const PACKAGE = resolve(import.meta.dirname, "../..")
const OLD = "server-v2026.12.01"
const NEW = "server-v2026.12.26"

let root: string

const git = (...args: ReadonlyArray<string>) =>
	execFileSync(
		"git",
		["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
		{ cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
	).trim()

const release = (tag: string, alchemy: string) => {
	const catalogs = { alchemy: { "@alchemy.run/cloudflare": alchemy } }
	writeFileSync(join(root, "package.json"), JSON.stringify({ name: "clone", workspaces: { catalogs } }))
	git("add", "package.json")
	git("commit", "--quiet", "-m", tag)
	git("tag", tag)
}

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "customer-upgrade-")))
	git("init", "--quiet")
	release(OLD, "2.0.0-beta.87")
	release(NEW, "2.0.0-beta.88")
	// Untracked, so a checkout of either release leaves the installer in place.
	mkdirSync(join(root, "packages/setup"), { recursive: true })
	cpSync(join(PACKAGE, "src"), join(root, "packages/setup/src"), { recursive: true })
	symlinkSync(join(PACKAGE, "node_modules"), join(root, "packages/setup/node_modules"))
	writeFileSync(
		join(root, ".env.customer-acme"),
		"HAZEL_ZONE=chat.example.com\nCLOUDFLARE_API_TOKEN=token\nCLOUDFLARE_ACCOUNT_ID=account\n",
	)
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

/** Runs the upgrade to `to`; `store`: the version Cloudflare reports, or undefined when it refuses to say. */
const upgrade = (options: { to: string; running: string; store: number | undefined }) => {
	const settings =
		options.store === undefined
			? { success: false }
			: {
					success: true,
					result: {
						bindings: [
							{
								type: "plain_text",
								name: "ALCHEMY_STATE_STORE_VERSION",
								text: `${options.store}`,
							},
						],
					},
				}
	writeFileSync(
		join(root, "fetch.ts"),
		`globalThis.fetch = (async (input) => {
	const url = String(input)
	if (url === "https://api.chat.example.com/version")
		return Response.json({ version: ${JSON.stringify(git("rev-parse", options.running))} })
	if (url.endsWith("/accounts/account/workers/scripts/alchemy-state-store/settings"))
		return Response.json(${JSON.stringify(settings)}, { status: ${options.store === undefined ? 403 : 200} })
	throw new Error("Unexpected request: " + url)
}) as typeof fetch
`,
	)
	git("checkout", "--quiet", "--detach", options.running)
	const result = spawnSync(
		"bun",
		[
			"--preload",
			join(root, "fetch.ts"),
			join(root, "packages/setup/src/index.ts"),
			"customer-upgrade",
			"acme",
			"--to",
			options.to,
			"--allow-downgrade",
			"--yes",
		],
		{ cwd: root, encoding: "utf8" },
	)
	return {
		code: result.status,
		output: result.stdout + result.stderr,
		head: git("describe", "--tags", "HEAD"),
	}
}

describe("customer-upgrade to a release the state store is too new for", () => {
	test("refuses before it switches releases, --allow-downgrade or not", { timeout: 60_000 }, () => {
		const { code, output, head } = upgrade({ to: OLD, running: NEW, store: 9 })
		expect(head).toBe(NEW)
		expect(code).toBe(1)
		expect(output).toContain("state store")
		expect(output).toContain("v9")
		expect(output).toContain("2.0.0-beta.88")
	})

	test("goes by the running release when Cloudflare does not say", { timeout: 60_000 }, () => {
		const { code, output, head } = upgrade({ to: OLD, running: NEW, store: undefined })
		expect(head).toBe(NEW)
		expect(code).toBe(1)
		expect(output).toContain("state store")
	})

	test("still moves an install whose store is older forward", { timeout: 60_000 }, () => {
		expect(upgrade({ to: NEW, running: OLD, store: 8 }).head).toBe(NEW)
	})

	test("still switches back while the store is one the release can use", { timeout: 60_000 }, () => {
		// The upgrade failed before it raised the store.
		expect(upgrade({ to: OLD, running: NEW, store: 8 }).head).toBe(OLD)
	})
})
