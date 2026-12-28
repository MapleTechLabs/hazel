import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { afterEach, vi } from "vitest"
import { GitHubApiClient, isGitHubPRUrl, parseGitHubPRUrl } from "./api-client"

afterEach(() => void vi.unstubAllGlobals())

describe("GitHub API client requests", () => {
	it.effect("name their sender, which GitHub requires", () => {
		const refused: Array<string> = []
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const request = new Request(input, init)
			if (request.headers.get("user-agent")) return Response.json({ total_count: 0, repositories: [] })
			refused.push(new URL(request.url).pathname)
			return Response.json({ message: "Request forbidden" }, { status: 403 })
		})
		return Effect.gen(function* () {
			const github = yield* GitHubApiClient
			// Only the first of these answers is one the call can read.
			expect(yield* github.fetchRepositories("token", 1, 30)).toMatchObject({ repositories: [] })
			yield* Effect.exit(github.fetchPR("foo", "bar", 1, "token"))
			yield* Effect.exit(github.fetchPRPublic("foo", "bar", 1))
			yield* Effect.exit(github.getAccountInfo("token"))
			expect(refused).toEqual([])
		}).pipe(Effect.provide(GitHubApiClient.layer))
	})
})

describe("GitHub API client URL parsing", () => {
	describe("parseGitHubPRUrl", () => {
		it("parses standard PR URLs", () => {
			expect(parseGitHubPRUrl("https://github.com/foo/bar/pull/123")).toEqual({
				owner: "foo",
				repo: "bar",
				number: 123,
			})
		})

		it("parses PR URLs with extra paths", () => {
			expect(parseGitHubPRUrl("https://github.com/foo/bar/pull/123/files")).toEqual({
				owner: "foo",
				repo: "bar",
				number: 123,
			})
		})

		it("rejects non-PR URLs", () => {
			expect(parseGitHubPRUrl("https://github.com/foo/bar/issues/123")).toBeNull()
			expect(parseGitHubPRUrl("https://example.com/foo/bar/pull/123")).toBeNull()
		})

		it("rejects invalid owner or repo names", () => {
			expect(parseGitHubPRUrl("https://github.com/invalid!/repo/pull/1")).toBeNull()
			expect(parseGitHubPRUrl("https://github.com/owner/invalid%20repo/pull/1")).toBeNull()
		})

		it("rejects invalid PR numbers", () => {
			expect(parseGitHubPRUrl("https://github.com/foo/bar/pull/0")).toBeNull()
			expect(parseGitHubPRUrl("https://github.com/foo/bar/pull/NaN")).toBeNull()
		})
	})

	describe("isGitHubPRUrl", () => {
		it("detects PR URLs", () => {
			expect(isGitHubPRUrl("https://github.com/foo/bar/pull/123")).toBe(true)
			expect(isGitHubPRUrl("https://github.com/foo/bar/pull/123/commits")).toBe(true)
		})

		it("returns false for non-PR URLs", () => {
			expect(isGitHubPRUrl("https://github.com/foo/bar/issues/123")).toBe(false)
			expect(isGitHubPRUrl("https://example.com/foo/bar/pull/123")).toBe(false)
		})
	})
})
