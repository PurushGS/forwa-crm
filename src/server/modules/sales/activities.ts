/**
 * Sales-flow rules for logged activities:
 * - F8: a `call` with `payload.disposition` sets last_disposition / last_disposition_at (and
 *   next_follow_up_at when given) on the record, in the activity's transaction.
 * - F11: a `whatsapp` on a DND lead is refused unless a manager+ sends `override: true`.
 */
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { can } from "../../auth/policy";
import { AppError, forbidden } from "../../lib/errors";
import type { ObjectDef } from "../metadata/service";
import { normalizeValue, type RecordData } from "../records/values";
import { CALL_BACK_DISPOSITION, DND_DISPOSITION, F } from "./fields";

const fieldError = (key: string, message: string, summary: string) => new AppError("validation_failed", summary, { fields: { [key]: message } });

const callPayloadSchema = z.looseObject({
  disposition: z.string().trim().min(1).optional(),
  subDisposition: z.string().trim().max(200).optional(),
  durationSec: z.coerce.number().int().min(0).max(86_400).optional(),
  notes: z.string().max(20_000).optional(),
  nextFollowUpAt: z.union([z.string(), z.null()]).optional(),
});

export type ActivityPlan = {
  body: string;
  payload: Record<string, unknown>;
  /** Fields to set on the record in the same transaction (via applySystemPatch). */
  recordPatch: RecordData | null;
};

/** Manager-level users may override DND; uses the reassign permission as the "manager+" marker. */
const canOverrideDnd = (actor: Actor) => can(actor, "records.reassign");

export function planActivity(
  actor: Actor,
  obj: ObjectDef,
  record: { data: RecordData },
  input: { type: string; body: string; payload: Record<string, unknown>; override?: boolean },
): ActivityPlan {
  if (input.type === "whatsapp" && record.data[F.dnd] === true) {
    if (!input.override) throw fieldError(F.dnd, "is on", "This lead is on DND. WhatsApp is blocked unless a manager overrides it.");
    if (!canOverrideDnd(actor)) throw forbidden("Only a manager or admin can override DND");
    return { body: input.body, payload: { ...input.payload, dndOverride: true }, recordPatch: null };
  }
  if (input.type !== "call") return { body: input.body, payload: input.payload, recordPatch: null };

  const parsed = callPayloadSchema.safeParse(input.payload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key = String(issue?.path[0] ?? "payload");
    throw fieldError(key, issue?.message ?? "is invalid", `payload.${key} ${issue?.message ?? "is invalid"}`);
  }
  const p = parsed.data;
  const field = (key: string) => obj.fields.find((f) => f.key === key);
  const payload: Record<string, unknown> = { ...p };
  const patch: RecordData = {};

  if (p.nextFollowUpAt) {
    const t = new Date(p.nextFollowUpAt.trim());
    if (Number.isNaN(t.getTime())) throw fieldError("nextFollowUpAt", "must be a valid date", "payload.nextFollowUpAt must be a valid date");
    const at = t.toISOString();
    payload.nextFollowUpAt = at;
    if (field(F.nextFollowUpAt)) patch[F.nextFollowUpAt] = at;
  }

  const dispositionField = field(F.lastDisposition);
  if (p.disposition && dispositionField) {
    let value: string;
    try {
      value = String(normalizeValue(dispositionField, p.disposition));
    } catch {
      const allowed = (dispositionField.config.options ?? []).map((o) => o.value).join(", ");
      throw fieldError("disposition", `must be one of: ${allowed}`, `Unknown disposition '${p.disposition}'`);
    }
    payload.disposition = value;
    const option = dispositionField.config.options?.find((o) => o.value === value);
    if (option) payload.dispositionLabel = option.label;
    if (value === CALL_BACK_DISPOSITION && !p.nextFollowUpAt) {
      throw fieldError("nextFollowUpAt", "is required for Call back requested", "Pick a follow-up time for the call back");
    }
    patch[F.lastDisposition] = value;
    if (field(F.lastDispositionAt)) patch[F.lastDispositionAt] = new Date().toISOString();
    if (value === DND_DISPOSITION && field(F.dnd)) {
      patch[F.dnd] = true;
      if (field(F.consentSource)) patch[F.consentSource] = "call disposition";
    }
  }

  const body = input.body || p.notes?.trim() || "";
  return { body, payload, recordPatch: Object.keys(patch).length ? patch : null };
}
