import { z } from "zod";
import { AppError } from "../../lib/errors";
import { toE164 } from "../../lib/phone";
import type { FieldDef, ObjectDef } from "../metadata/service";
import { mapInput } from "./hooks";

export type RecordData = Record<string, unknown>;

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

export const normalizeEmail = (v: string) => v.trim().toLowerCase();


function matchOption(field: FieldDef, raw: string): string | undefined {
  const options = field.config.options ?? [];
  const needle = raw.trim().toLowerCase();
  return options.find((o) => o.value.toLowerCase() === needle || o.label.toLowerCase() === needle)?.value;
}

const optionString = (field: FieldDef) =>
  z.string().transform((raw, ctx) => {
    const match = matchOption(field, raw);
    if (!match) {
      ctx.addIssue({ code: "custom", message: `must be one of: ${(field.config.options ?? []).map((o) => o.value).join(", ")}` });
      return z.NEVER;
    }
    return match;
  });

const optionValue = (field: FieldDef) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v))
    .pipe(optionString(field));

// Accepts "1,250", "₹ 1250.50", "-3"; anything without a number in it ("abc", "N/A") is an error, never 0.
const NUMERIC_TEXT = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

const numeric = z.union([z.number(), z.string()]).transform((raw, ctx) => {
  const text = typeof raw === "number" ? "" : raw.replace(/[,\s]/g, "").replace(/^[^\d-.]+/, "");
  const n = typeof raw === "number" ? raw : NUMERIC_TEXT.test(text) ? Number(text) : NaN;
  if (!Number.isFinite(n)) {
    ctx.addIssue({ code: "custom", message: "must be a number" });
    return z.NEVER;
  }
  return n;
});

const dateLike = (kind: "date" | "datetime") =>
  z.union([z.string(), z.number(), z.date()]).transform((raw, ctx) => {
    const d = raw instanceof Date ? raw : new Date(typeof raw === "string" ? raw.trim() : raw);
    if (Number.isNaN(d.getTime())) {
      ctx.addIssue({ code: "custom", message: "must be a valid date" });
      return z.NEVER;
    }
    if (kind === "date" && typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return raw.trim();
    return kind === "date" ? d.toISOString().slice(0, 10) : d.toISOString();
  });

const TRUE = new Set(["true", "yes", "y", "1"]);
const FALSE = new Set(["false", "no", "n", "0"]);

function schemaFor(field: FieldDef): z.ZodType<unknown> {
  switch (field.type) {
    case "text":
    case "textarea":
      return z.union([z.string(), z.number(), z.boolean()]).transform((v) => String(v).trim()).pipe(z.string().max(field.type === "text" ? 1000 : 100_000));
    case "email":
      return z.string().transform(normalizeEmail).pipe(z.email("must be a valid email"));
    case "phone":
      return z.union([z.string(), z.number()]).transform((v, ctx) => {
        const e164 = toE164(String(v));
        if (!e164) {
          ctx.addIssue({ code: "custom", message: "must be a valid phone number" });
          return z.NEVER;
        }
        return e164;
      });
    case "url":
      return z.string().trim().max(2000);
    case "number":
    case "currency":
      return numeric;
    case "boolean":
      return z.union([z.boolean(), z.string(), z.number()]).transform((v, ctx) => {
        if (typeof v === "boolean") return v;
        const s = String(v).trim().toLowerCase();
        if (TRUE.has(s)) return true;
        if (FALSE.has(s)) return false;
        ctx.addIssue({ code: "custom", message: "must be true or false" });
        return z.NEVER;
      });
    case "date":
      return dateLike("date");
    case "datetime":
      return dateLike("datetime");
    case "select":
    case "stage":
      return optionValue(field);
    case "multiselect":
      return z
        .union([z.array(z.union([z.string(), z.number()])), z.string()])
        .transform((v) => (Array.isArray(v) ? v.map(String) : v.split(/[,;]/)).map((s) => s.trim()).filter(Boolean))
        .pipe(z.array(optionString(field)));
    case "user":
    case "relation":
      return z.uuid("must be a valid id");
  }
}

const schemaCache = new WeakMap<FieldDef, z.ZodType<unknown>>();
const fieldSchema = (field: FieldDef) => {
  let s = schemaCache.get(field);
  if (!s) schemaCache.set(field, (s = schemaFor(field)));
  return s;
};

/** Normalize a single value for a field; throws on invalid input. Used by filters too. */
export function normalizeValue(field: FieldDef, raw: unknown): unknown {
  if (isBlank(raw)) return null;
  const res = fieldSchema(field).safeParse(raw);
  if (!res.success) throw new AppError("validation_failed", `${field.label} ${res.error.issues[0]?.message ?? "is invalid"}`);
  return res.data;
}

export type NormalizeOptions = {
  /** "reject" for API callers (typos surface as 422); "strip" for webhooks/imports with noisy payloads. */
  unknown: "reject" | "strip";
  /** Enforce required fields (on create). */
  requireAll: boolean;
};

/**
 * Validate and coerce a data payload against the object's field definitions.
 * Returns only known keys; `null` means "clear this field".
 */
export function normalizeData(obj: ObjectDef, raw: RecordData, opts: NormalizeOptions): RecordData {
  const input = mapInput(obj, raw);
  const byKey = new Map(obj.fields.map((f) => [f.key, f]));
  const out: RecordData = {};
  const errors: Record<string, string> = {};

  for (const [key, raw] of Object.entries(input)) {
    const field = byKey.get(key);
    if (!field) {
      if (opts.unknown === "reject") errors[key] = "is not a field on this object";
      continue;
    }
    if (isBlank(raw)) {
      out[key] = null;
      continue;
    }
    const res = fieldSchema(field).safeParse(raw);
    if (res.success) out[key] = res.data;
    else errors[key] = res.error.issues[0]?.message ?? "is invalid";
  }

  if (opts.requireAll) {
    for (const f of obj.fields) if (f.required && isBlank(out[f.key]) && !errors[f.key]) errors[f.key] = "is required";
  }

  if (Object.keys(errors).length) {
    const summary = Object.entries(errors)
      .map(([k, m]) => `${k} ${m}`)
      .join("; ");
    throw new AppError("validation_failed", summary, { fields: errors });
  }
  return out;
}

/** Apply a normalized patch to existing data: null deletes the key. */
export function mergeData(existing: RecordData, patch: RecordData): RecordData {
  const next: RecordData = { ...existing };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete next[k];
    else next[k] = v;
  }
  return next;
}

const SEARCHABLE: FieldDef["type"][] = ["text", "email", "phone", "url", "select", "stage"];

export function buildSearchText(obj: ObjectDef, data: RecordData): string {
  return obj.fields
    .filter((f) => SEARCHABLE.includes(f.type) && data[f.key] != null)
    .map((f) => String(data[f.key]).toLowerCase())
    .join(" ")
    .slice(0, 4000);
}

/**
 * F14: digits of every phone value, each terminated by ';' ("919876543210;"), so a search can match
 * a number's suffix with `like '%<last digits>;%'` on the trigram index. Null without phones.
 */
export function buildSearchDigits(obj: ObjectDef, data: RecordData): string | null {
  const out = obj.fields
    .filter((f) => f.type === "phone" && data[f.key] != null)
    .map((f) => `${String(data[f.key]).replace(/\D/g, "")};`)
    .filter((d) => d.length > 1)
    .join("");
  return out || null;
}

export function diffData(before: RecordData, after: RecordData): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) changes[key] = { from: before[key] ?? null, to: after[key] ?? null };
  }
  return changes;
}

export const stageField = (obj: ObjectDef) => obj.fields.find((f) => f.type === "stage");
export const uniqueFields = (obj: ObjectDef) => obj.fields.filter((f) => f.isUnique);
