/**
 * Sales-flow rules on every record write (UI, REST, MCP, webhooks, imports). Each rule keys off the
 * fields being present on the object, so they apply to leads by default and to any object an admin
 * gives the same fields. No queries: everything needed is on the rows and the object metadata.
 */
import { AppError } from "../../lib/errors";
import type { HookContext } from "../records/hooks";
import { registerRecordHook } from "../records/hooks";
import { stageField, type RecordData } from "../records/values";
import type { ObjectDef } from "../metadata/service";
import { CONSENT_FIELDS, F } from "./fields";

const has = (obj: ObjectDef, key: string) => obj.fields.some((f) => f.key === key);
const blank = (v: unknown) => v === null || v === undefined || v === "";

export const lostReasonRequired = () =>
  new AppError("validation_failed", "Pick a lost reason before moving this lead to Lost", { fields: { [F.lostReason]: "is required when the stage is Lost" } });

function lostStages(obj: ObjectDef): { key: string; values: Set<string> } | null {
  const stage = stageField(obj);
  if (!stage || !has(obj, F.lostReason)) return null;
  const values = new Set((stage.config.options ?? []).filter((o) => o.category === "lost").map((o) => o.value));
  return values.size ? { key: stage.key, values } : null;
}

/** Who changed consent, for consent_source when the caller doesn't say. */
const sourceLabel = (ctx: Pick<HookContext, "source">) => (ctx.source === "session" ? "app" : ctx.source);

registerRecordHook({
  name: "sales_flow.rules",
  order: 60,
  beforeCreate(ctx, rows) {
    const lost = lostStages(ctx.obj);
    const consent = has(ctx.obj, F.consentUpdatedAt);
    const legacy = has(ctx.obj, F.legacyFollowUp) && has(ctx.obj, F.nextFollowUpAt);
    for (const row of rows) {
      if (legacy) carryLegacyFollowUp(row.data, row.data);
      if (lost && lost.values.has(String(row.data[lost.key])) && blank(row.data[F.lostReason])) {
        ctx.reject(row, lostReasonRequired());
        continue;
      }
      if (consent) {
        delete row.data[F.consentUpdatedAt]; // read-only: only this hook sets it
        if (CONSENT_FIELDS.some((k) => !blank(row.data[k]))) stampConsent(ctx, row.data, row.data);
      }
    }
  },
  beforeUpdate(ctx, rows) {
    const lost = lostStages(ctx.obj);
    const consent = has(ctx.obj, F.consentUpdatedAt);
    const legacy = has(ctx.obj, F.legacyFollowUp) && has(ctx.obj, F.nextFollowUpAt);
    for (const row of rows) {
      if (legacy) carryLegacyFollowUp(row.patch, row.data);
      if (lost && lost.values.has(String(row.data[lost.key])) && blank(row.data[F.lostReason])) {
        // Entering Lost, or clearing the reason of a lead that is already Lost.
        const entering = !lost.values.has(String(row.current.data[lost.key]));
        if (entering || F.lostReason in row.patch) {
          ctx.reject(row, lostReasonRequired());
          continue;
        }
      }
      if (consent) {
        const prior = row.current.data[F.consentUpdatedAt];
        if (blank(prior)) delete row.data[F.consentUpdatedAt];
        else row.data[F.consentUpdatedAt] = prior;
        const changed = CONSENT_FIELDS.some((k) => (row.data[k] ?? null) !== (row.current.data[k] ?? null));
        if (changed) stampConsent(ctx, row.patch, row.data);
      }
    }
  },
});

function stampConsent(ctx: Pick<HookContext, "source">, sent: RecordData, data: RecordData) {
  data[F.consentUpdatedAt] = new Date().toISOString();
  if (blank(sent[F.consentSource])) data[F.consentSource] = sourceLabel(ctx);
}

/** Integrations still sending the old `follow_up_date` keep working: it fills next_follow_up_at (10:00 IST). */
function carryLegacyFollowUp(sent: RecordData, data: RecordData) {
  const day = sent[F.legacyFollowUp];
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || F.nextFollowUpAt in sent) return;
  data[F.nextFollowUpAt] = new Date(`${day}T10:00:00+05:30`).toISOString();
}
