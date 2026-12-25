import { availableParallelism } from "node:os"

/**
 * Vitest's worker limit for local runs: a quarter of the cores, at least two. Vitest's own default is
 * every core but one, so a few test runs in parallel worktrees overload the machine and time out.
 * CI keeps the default. `--maxWorkers` and `VITEST_MAX_WORKERS` still win over this.
 */
export const maxWorkers = process.env.CI ? undefined : Math.max(2, Math.floor(availableParallelism() / 4))
