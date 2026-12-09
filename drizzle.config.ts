import { defineConfig } from "drizzle-kit";
import { loadEnv } from "./scripts/env";

loadEnv();

export default defineConfig({
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL! },
});
