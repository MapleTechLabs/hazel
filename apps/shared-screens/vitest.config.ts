import { defineConfig } from "vitest/config"
import { maxWorkers } from "../../scripts/vitest-workers.ts"

export default defineConfig({ test: { maxWorkers } })
