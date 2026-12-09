import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "vitest/config";

const env = config({ path: ".env.test" }).parsed ?? {};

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
