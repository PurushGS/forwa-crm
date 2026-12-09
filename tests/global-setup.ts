import { execSync } from "node:child_process";
import { readEnvFiles } from "../scripts/env";

export default function setup() {
  execSync("tsx scripts/migrate.ts", { env: { ...process.env, ...readEnvFiles(".env.test"), ENV_FILE: ".env.test" }, stdio: "inherit" });
}
