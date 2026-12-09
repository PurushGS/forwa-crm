import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { importJobs, users } from "../../db/schema";
import { AppError, notFound } from "../../lib/errors";
import { getObject, getObjectById, type ObjectDef } from "../metadata/service";
import { BULK_MAX, bulkWrite, type BulkItem } from "../records/bulk";
import { parseCsv } from "./csv";

/** Special mapping target: resolves an owner by email or name. */
export const OWNER_TARGET = "__owner";
const MAX_STORED_ERRORS = 500;

export const importOptionsSchema = z.object({
  mode: z.enum(["upsert", "create"]).default("upsert"),
  mapping: z.record(z.string(), z.string()).default({}),
});
export type ImportOptions = z.input<typeof importOptionsSchema>;

type JobRow = typeof importJobs.$inferSelect;
const serialize = (j: JobRow, objectKey: string) => ({
  id: j.id,
  objectKey,
  source: j.source,
  fileName: j.fileName,
  status: j.status,
  mode: j.mode,
  total: j.total,
  created: j.created,
  updated: j.updated,
  failed: j.failed,
  errors: j.errors,
  createdAt: j.createdAt.toISOString(),
  finishedAt: j.finishedAt?.toISOString() ?? null,
});
export type ImportJob = ReturnType<typeof serialize>;

const simplify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Explicit mapping wins; otherwise match headers to field keys/labels ignoring case and punctuation. */
export function resolveMapping(obj: ObjectDef, headers: string[], explicit: Record<string, string>): Record<string, string> {
  if (Object.keys(explicit).length) {
    const bad = Object.values(explicit).filter((t) => t !== OWNER_TARGET && t !== "" && !obj.fields.some((f) => f.key === t));
    if (bad.length) throw new AppError("validation_failed", `Unknown fields in mapping: ${bad.join(", ")}`);
    return Object.fromEntries(Object.entries(explicit).filter(([, t]) => t));
  }
  const mapping: Record<string, string> = {};
  for (const h of headers) {
    const s = simplify(h);
    const field = obj.fields.find((f) => simplify(f.key) === s || simplify(f.label) === s);
    if (field) mapping[h] = field.key;
    else if (["owner", "owneremail", "assignedto", "agent"].includes(s)) mapping[h] = OWNER_TARGET;
  }
  return mapping;
}

async function ownerResolver(actor: Actor) {
  const rows = await db.select({ id: users.id, email: users.email, name: users.name }).from(users).where(eq(users.workspaceId, actor.workspaceId));
  const index = new Map<string, string>();
  for (const u of rows) {
    index.set(u.email.toLowerCase(), u.id);
    index.set(u.name.toLowerCase(), u.id);
  }
  return (value: string) => index.get(value.trim().toLowerCase());
}

export type ImportSource = { kind: "csv" | "sheet"; fileName?: string | null; body: ReadableStream<Uint8Array> };

/**
 * Stream-parse CSV and write it in BULK_MAX batches (each batch its own transaction), so memory is
 * bounded regardless of file size and progress is visible while the job runs.
 */
export async function runImport(actor: Actor, objectKey: string, source: ImportSource, options: ImportOptions): Promise<ImportJob> {
  assertCan(actor, "records.import");
  const obj = await getObject(actor.workspaceId, objectKey);
  const opts = importOptionsSchema.parse(options);
  const [job] = await db
    .insert(importJobs)
    .values({ workspaceId: actor.workspaceId, objectId: obj.id, source: source.kind, fileName: source.fileName ?? null, mode: opts.mode, createdBy: actor.userId })
    .returning();

  const counts = { total: 0, created: 0, updated: 0, failed: 0 };
  const errors: { row: number; error: string }[] = [];
  const resolveOwner = await ownerResolver(actor);
  let mapping: Record<string, string> | null = null;
  let batch: { row: number; item: BulkItem }[] = [];

  const flush = async () => {
    if (!batch.length) return;
    const current = batch;
    batch = [];
    const res = await bulkWrite(actor, obj.key, current.map((b) => b.item), { mode: opts.mode, source: `import:${source.kind}`, unknown: "strip", createdActivity: "imported" });
    counts.created += res.created;
    counts.updated += res.updated;
    counts.failed += res.failed;
    for (const e of res.errors) if (errors.length < MAX_STORED_ERRORS) errors.push({ row: current[e.index].row, error: e.error });
    await db.update(importJobs).set({ ...counts }).where(eq(importJobs.id, job.id));
  };

  try {
    let rowNumber = 1; // header is row 1
    for await (const { row: raw, error } of parseCsv(source.body)) {
      rowNumber++;
      counts.total++;
      if (error) {
        counts.failed++;
        if (errors.length < MAX_STORED_ERRORS) errors.push({ row: rowNumber, error });
        continue;
      }
      mapping ??= resolveMapping(obj, Object.keys(raw), opts.mapping);
      if (!Object.keys(mapping).length) throw new AppError("validation_failed", "No CSV columns match fields on this object; provide a mapping");
      const data: Record<string, unknown> = {};
      let ownerId: string | null | undefined;
      let ownerError: string | null = null;
      for (const [header, target] of Object.entries(mapping)) {
        const value = raw[header];
        if (value === undefined || value === "") continue;
        if (target === OWNER_TARGET) {
          ownerId = resolveOwner(value);
          if (!ownerId) ownerError = `Unknown owner '${value}'`;
        } else data[target] = value;
      }
      if (ownerError) {
        counts.failed++;
        if (errors.length < MAX_STORED_ERRORS) errors.push({ row: rowNumber, error: ownerError });
        continue;
      }
      batch.push({ row: rowNumber, item: { data, ...(ownerId ? { ownerId } : {}) } });
      if (batch.length >= BULK_MAX) await flush();
    }
    await flush();
    const [done] = await db
      .update(importJobs)
      .set({ ...counts, errors, status: "completed", finishedAt: new Date() })
      .where(eq(importJobs.id, job.id))
      .returning();
    return serialize(done, obj.key);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db
      .update(importJobs)
      .set({ ...counts, errors: [...errors, { row: 0, error: message }], status: "failed", finishedAt: new Date() })
      .where(eq(importJobs.id, job.id));
    throw e;
  }
}

/** Convert a Google Sheets share/edit URL into its CSV export URL. */
export function sheetCsvUrl(sheetUrl: string): string {
  const m = sheetUrl.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!m) throw new AppError("validation_failed", "Not a Google Sheets URL");
  const gid = sheetUrl.match(/[#&?]gid=(\d+)/)?.[1] ?? "0";
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv&gid=${gid}`;
}

export async function fetchSheet(sheetUrl: string, fetchImpl: typeof fetch = fetch): Promise<ImportSource> {
  const res = await fetchImpl(sheetCsvUrl(sheetUrl), { redirect: "follow", signal: AbortSignal.timeout(60_000) });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !res.body || type.includes("text/html")) {
    throw new AppError("validation_failed", "Could not read the sheet. Share it as 'Anyone with the link can view' and try again.");
  }
  return { kind: "sheet", fileName: sheetUrl, body: res.body };
}

export async function listImports(actor: Actor, limit = 50): Promise<ImportJob[]> {
  assertCan(actor, "records.import");
  const rows = await db.select().from(importJobs).where(eq(importJobs.workspaceId, actor.workspaceId)).orderBy(desc(importJobs.createdAt)).limit(limit);
  return Promise.all(rows.map(async (j) => serialize(j, (await getObjectById(actor.workspaceId, j.objectId)).key)));
}

export async function getImport(actor: Actor, id: string): Promise<ImportJob> {
  assertCan(actor, "records.import");
  if (!z.uuid().safeParse(id).success) throw notFound("Import");
  const [j] = await db.select().from(importJobs).where(and(eq(importJobs.id, id), eq(importJobs.workspaceId, actor.workspaceId), sql`true`));
  if (!j) throw notFound("Import");
  return serialize(j, (await getObjectById(actor.workspaceId, j.objectId)).key);
}
