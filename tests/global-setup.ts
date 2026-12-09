import { execSync } from "node:child_process";

export default function setup() {
  execSync("tsx scripts/migrate.ts", { env: { ...process.env, ENV_FILE: ".env.test" }, stdio: "inherit" });
}
