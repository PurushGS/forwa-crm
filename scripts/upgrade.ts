/**
 * Bring every existing workspace up to the current default schema (missing system fields + upgrade
 * steps). Idempotent; run after `pnpm db:migrate` on every deploy.
 *   pnpm db:upgrade
 */
import { loadEnv } from "./env";

loadEnv();

async function main() {
  const { ensureDefaultSchema } = await import("../src/server/modules/setup/default-schema");
  const { db, pg } = await import("../src/server/db/client");
  const { workspaces } = await import("../src/server/db/schema");
  const all = await db.select({ id: workspaces.id, slug: workspaces.slug }).from(workspaces);
  for (const ws of all) {
    const r = await ensureDefaultSchema(ws.id);
    console.log(`${ws.slug}: ${r.addedFields.length ? `added ${r.addedFields.join(", ")}` : "fields up to date"}; ${r.steps.length} upgrade step(s)`);
  }
  console.log(`upgraded ${all.length} workspace(s)`);
  await pg.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
