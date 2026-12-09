/**
 * System fields and upgrade steps that every workspace must have, new or existing.
 *
 * Features declare them in their own file with registerSystemFields() / registerUpgradeStep() and
 * add one import line to ./registry.ts. ensureDefaultSchema() is idempotent: it adds missing fields
 * (never changes existing ones, so admin edits to labels/options survive) and runs every step. It
 * runs for new workspaces (provisionWorkspace), from `pnpm db:upgrade` and so from seed.
 */
import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { db, type Tx } from "../../db/client";
import { fields, objects } from "../../db/schema";
import { invalidateMetadata, systemFieldInputSchema } from "../metadata/service";

type FieldSet = { feature: string; objectKey: string; fields: ReturnType<typeof systemFieldInputSchema.parse>[] };
export type SystemFieldInput = z.input<typeof systemFieldInputSchema>;
export type UpgradeStep = {
  /** Stable, unique id, e.g. "capture.backfill_enquiry_count". */
  name: string;
  /** Must be idempotent: it runs on every upgrade. */
  run: (tx: Tx, workspaceId: string) => Promise<void>;
};

const fieldSets: FieldSet[] = [];
const steps: UpgradeStep[] = [];

/** Fields `feature` needs on `objectKey`. Skipped for workspaces without that object. */
export function registerSystemFields(feature: string, objectKey: string, list: SystemFieldInput[]) {
  fieldSets.push({ feature, objectKey, fields: list.map((f) => systemFieldInputSchema.parse(f)) });
}

export function registerUpgradeStep(step: UpgradeStep) {
  if (steps.some((s) => s.name === step.name)) throw new Error(`Upgrade step '${step.name}' is already registered`);
  steps.push(step);
}

export type UpgradeReport = { workspaceId: string; addedFields: string[]; steps: string[] };

export async function ensureDefaultSchema(workspaceId: string): Promise<UpgradeReport> {
  await import("./registry");
  const report: UpgradeReport = { workspaceId, addedFields: [], steps: [] };
  await db.transaction(async (tx) => {
    // Serialise concurrent upgrades of the same workspace.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ensure_default_schema:${workspaceId}`}))`);
    const objRows = await tx.select({ id: objects.id, key: objects.key }).from(objects).where(eq(objects.workspaceId, workspaceId));
    for (const obj of objRows) {
      const wanted = fieldSets.filter((s) => s.objectKey === obj.key).flatMap((s) => s.fields);
      if (!wanted.length) continue;
      const have = await tx.select({ key: fields.key, position: fields.position }).from(fields).where(and(eq(fields.workspaceId, workspaceId), eq(fields.objectId, obj.id)));
      const existing = new Set(have.map((f) => f.key));
      let position = Math.max(-1, ...have.map((f) => f.position)) + 1;
      const missing = wanted.filter((f, i) => !existing.has(f.key) && wanted.findIndex((w) => w.key === f.key) === i);
      if (!missing.length) continue;
      await tx.insert(fields).values(
        missing.map((f) => ({ workspaceId, objectId: obj.id, key: f.key, label: f.label, type: f.type, config: f.config, required: f.required, isUnique: f.isUnique, showInTable: f.showInTable, readOnly: f.readOnly, isSystem: true, position: f.position ?? position++ })),
      );
      report.addedFields.push(...missing.map((f) => `${obj.key}.${f.key}`));
    }
    for (const step of steps) {
      await step.run(tx, workspaceId);
      report.steps.push(step.name);
    }
  });
  invalidateMetadata(workspaceId);
  return report;
}
