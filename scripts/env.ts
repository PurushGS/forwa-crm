/**
 * Env-file loading for scripts, drizzle-kit and vitest (Next.js loads .env.local itself).
 *
 * `ENV_FILE` picks the base file (default `.env.local`). A sibling `<base>.local` overrides it,
 * e.g. `.env.test.local` over the tracked `.env.test`, so a worktree points tests at its own
 * database without editing a tracked file. Variables already set in the process win.
 */
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";

export function envFiles(base = process.env.ENV_FILE ?? ".env.local"): string[] {
  return base.endsWith(".local") ? [base] : [`${base}.local`, base];
}

/** Values from the env files only (later files lose to earlier ones). */
export function readEnvFiles(base?: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const file of envFiles(base).reverse()) if (existsSync(file)) Object.assign(out, parse(readFileSync(file)));
  return out;
}

/** Fill process.env from the env files without overriding what is already set. */
export function loadEnv(base?: string) {
  for (const [k, v] of Object.entries(readEnvFiles(base))) process.env[k] ??= v;
}
