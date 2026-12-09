import path from "node:path";
import { defineConfig } from "vitest/config";
import { readEnvFiles } from "./scripts/env";

// .env.test, overridden by .env.test.local (worktrees point at their own test database there).
const env = readEnvFiles(".env.test");

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    env,
    globalSetup: ["tests/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
