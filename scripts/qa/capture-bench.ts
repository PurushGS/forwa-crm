/**
 * F12/F13 import throughput with the capture hooks on: import N leads, then re-import the same file
 * (every row becomes a re-enquiry: count bump, activity, event, aggregated owner notifications).
 *   pnpm exec tsx scripts/qa/capture-bench.ts [rows=10000]
 * Uses a throwaway workspace (slug "bench-capture") in the DATABASE_URL from .env.local; never run it
 * against a shared database.
 */
import { loadEnv } from "../env";

loadEnv();

async function main() {
  const n = Number(process.argv[2] ?? 10_000);
  const { provisionWorkspace } = await import("../../src/server/modules/workspaces/provision");
  const { runImport } = await import("../../src/server/modules/imports/service");
  const { db, pg } = await import("../../src/server/db/client");
  const { sql } = await import("drizzle-orm");

  const roles = ["admin", "manager", "agent", "agent", "agent"] as const;
  const { workspace, users } = await provisionWorkspace({
    name: "Bench capture",
    slug: "bench-capture",
    users: roles.map((role, i) => ({ name: `Bench ${role} ${i}`, email: `bench${i}@capture.dev`, role, password: "password123" })),
  });
  const admin = { workspaceId: workspace.id, userId: users[0].id, role: "admin" as const, label: users[0].name, via: "session" as const };

  const header = "name,email,phone,owner,utm_source,utm_medium,utm_campaign,landing_page";
  const line = (i: number, pass: number) =>
    `Lead ${i},lead${i}@bench.dev,+9190${String(i).padStart(8, "0")},${users[i % users.length].email},${pass ? "meta" : "google"},cpc,camp_${i % 7},https://x.dev/lp${pass}`;
  const csv = (pass: number) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        const enc = new TextEncoder();
        c.enqueue(enc.encode(header + "\n"));
        for (let i = 0; i < n; i += 1000) c.enqueue(enc.encode(Array.from({ length: Math.min(1000, n - i) }, (_, j) => line(i + j, pass)).join("\n") + "\n"));
        c.close();
      },
    });
  const mapping = { name: "name", email: "email", phone: "phone", owner: "__owner", utm_source: "utm_source", utm_medium: "last_utm_medium", utm_campaign: "utm_campaign", landing_page: "last_landing_page" };

  const time = async (label: string, pass: number) => {
    const t0 = performance.now();
    const job = await runImport(admin, "lead", { kind: "csv", fileName: `bench-${pass}.csv`, body: csv(pass) }, { mode: "upsert", mapping });
    const s = (performance.now() - t0) / 1000;
    console.log(`${label}: ${n} rows in ${s.toFixed(2)}s = ${Math.round(n / s)} rows/s  (created ${job.created}, updated ${job.updated}, failed ${job.failed})`);
  };
  await time("import (create)", 0);
  await time("re-import (re-enquiry)", 1);

  const [stats] = await db.execute<{ re: number; notes: number; twice: number; first_ok: number }>(sql`
    select
      (select count(*)::int from activities where workspace_id = ${workspace.id} and type = 're_enquiry') as re,
      (select count(*)::int from notifications where workspace_id = ${workspace.id} and type = 'record.re_enquiry') as notes,
      (select count(*)::int from records where workspace_id = ${workspace.id} and (data->>'enquiry_count')::int = 2) as twice,
      (select count(*)::int from records where workspace_id = ${workspace.id} and data->>'first_utm_source' = 'google' and data->>'last_utm_source' = 'meta') as first_ok`);
  console.log(`re_enquiry activities ${stats.re}, notifications ${stats.notes}, enquiry_count=2 rows ${stats.twice}, first=google/last=meta rows ${stats.first_ok}`);

  const t0 = performance.now();
  const hits = await db.execute(sql`select id from records where workspace_id = ${workspace.id} and search_digits like ${"%9000001234;%"}`);
  console.log(`phone search over ${n}: ${hits.length} hit in ${(performance.now() - t0).toFixed(1)}ms`);
  await pg.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
