import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { FIELD_TYPES, fields, objects, type FieldConfig, type FieldType } from "../../db/schema";
import { AppError, notFound } from "../../lib/errors";
import { patchSchema } from "../../lib/zod";

export type FieldDef = {
  id: string;
  key: string;
  label: string;
  type: FieldType;
  config: FieldConfig;
  required: boolean;
  isUnique: boolean;
  isSystem: boolean;
  showInTable: boolean;
  /** Server-maintained (e.g. first_touch_at): callers cannot write it. */
  readOnly: boolean;
  position: number;
};

export type ObjectDef = {
  id: string;
  key: string;
  label: string;
  pluralLabel: string;
  icon: string;
  color: string;
  primaryField: string;
  isSystem: boolean;
  fields: FieldDef[];
};

/** Per-workspace metadata cache. Schema changes are rare; reads happen on every request. */
const cache = new Map<string, { at: number; objects: ObjectDef[] }>();
const CACHE_TTL_MS = 60_000;

export function invalidateMetadata(workspaceId: string) {
  cache.delete(workspaceId);
}

export async function listObjects(workspaceId: string): Promise<ObjectDef[]> {
  const hit = cache.get(workspaceId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.objects;

  const [objRows, fieldRows] = await Promise.all([
    db.select().from(objects).where(eq(objects.workspaceId, workspaceId)).orderBy(asc(objects.position), asc(objects.createdAt)),
    db.select().from(fields).where(eq(fields.workspaceId, workspaceId)).orderBy(asc(fields.position), asc(fields.createdAt)),
  ]);
  const result: ObjectDef[] = objRows.map((o) => ({
    id: o.id,
    key: o.key,
    label: o.label,
    pluralLabel: o.pluralLabel,
    icon: o.icon,
    color: o.color,
    primaryField: o.primaryField,
    isSystem: o.isSystem,
    fields: fieldRows
      .filter((f) => f.objectId === o.id)
      .map((f) => ({
        id: f.id,
        key: f.key,
        label: f.label,
        type: f.type,
        config: f.config,
        required: f.required,
        isUnique: f.isUnique,
        isSystem: f.isSystem,
        showInTable: f.showInTable,
        readOnly: f.readOnly,
        position: f.position,
      })),
  }));
  cache.set(workspaceId, { at: Date.now(), objects: result });
  return result;
}

export async function getObject(workspaceId: string, key: string): Promise<ObjectDef> {
  const obj = (await listObjects(workspaceId)).find((o) => o.key === key);
  if (!obj) throw notFound(`Object '${key}'`);
  return obj;
}

export async function getObjectById(workspaceId: string, id: string): Promise<ObjectDef> {
  const obj = (await listObjects(workspaceId)).find((o) => o.id === id);
  if (!obj) throw notFound("Object");
  return obj;
}

const keySchema = z
  .string()
  .min(1)
  .max(48)
  .regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, digits and underscores, starting with a letter");

const optionSchema = z.object({
  value: z.string().min(1),
  label: z.string().min(1),
  color: z.string().optional(),
  category: z.enum(["open", "won", "lost"]).optional(),
});

export const fieldInputSchema = z.object({
  key: keySchema,
  label: z.string().min(1).max(80),
  type: z.enum(FIELD_TYPES),
  config: z
    .object({ options: z.array(optionSchema).optional(), targetObject: z.string().optional(), currency: z.string().optional() })
    .default({}),
  required: z.boolean().default(false),
  isUnique: z.boolean().default(false),
  showInTable: z.boolean().default(true),
  position: z.number().int().optional(),
});
/** System fields may also be read-only; admins cannot create or toggle that (see registerSystemFields). */
export const systemFieldInputSchema = fieldInputSchema.extend({ readOnly: z.boolean().default(false) });
export type FieldInput = z.input<typeof fieldInputSchema>;

export const objectInputSchema = z.object({
  key: keySchema,
  label: z.string().min(1).max(60),
  pluralLabel: z.string().min(1).max(60),
  icon: z.string().default("box"),
  color: z.string().default("slate"),
  primaryField: keySchema.default("name"),
  fields: z.array(fieldInputSchema).default([]),
});
export type ObjectInput = z.input<typeof objectInputSchema>;

export async function createObject(actor: Actor, input: ObjectInput, opts: { isSystem?: boolean } = {}): Promise<ObjectDef> {
  assertCan(actor, "schema.manage");
  const parsed = objectInputSchema.parse(input);
  const existing = await listObjects(actor.workspaceId);
  if (existing.some((o) => o.key === parsed.key)) throw new AppError("conflict", `Object '${parsed.key}' already exists`);

  const fieldList = parsed.fields.some((f) => f.key === parsed.primaryField)
    ? parsed.fields
    : [{ key: parsed.primaryField, label: "Name", type: "text" as const, config: {}, required: true, isUnique: false, showInTable: true }, ...parsed.fields];

  await db.transaction(async (tx) => {
    const [obj] = await tx
      .insert(objects)
      .values({
        workspaceId: actor.workspaceId,
        key: parsed.key,
        label: parsed.label,
        pluralLabel: parsed.pluralLabel,
        icon: parsed.icon,
        color: parsed.color,
        primaryField: parsed.primaryField,
        isSystem: opts.isSystem ?? false,
        position: existing.length,
      })
      .returning();
    if (fieldList.length) {
      await tx.insert(fields).values(
        fieldList.map((f, i) => ({
          workspaceId: actor.workspaceId,
          objectId: obj.id,
          key: f.key,
          label: f.label,
          type: f.type,
          config: f.config,
          required: f.required,
          isUnique: f.isUnique,
          showInTable: f.showInTable,
          isSystem: opts.isSystem ?? false,
          position: f.position ?? i,
        })),
      );
    }
  });
  invalidateMetadata(actor.workspaceId);
  return getObject(actor.workspaceId, parsed.key);
}

export async function addField(actor: Actor, objectKey: string, input: FieldInput): Promise<FieldDef> {
  assertCan(actor, "schema.manage");
  const obj = await getObject(actor.workspaceId, objectKey);
  const parsed = fieldInputSchema.parse(input);
  if (obj.fields.some((f) => f.key === parsed.key)) throw new AppError("conflict", `Field '${parsed.key}' already exists`);
  await db.insert(fields).values({
    workspaceId: actor.workspaceId,
    objectId: obj.id,
    key: parsed.key,
    label: parsed.label,
    type: parsed.type,
    config: parsed.config,
    required: parsed.required,
    isUnique: parsed.isUnique,
    showInTable: parsed.showInTable,
    position: parsed.position ?? obj.fields.length,
  });
  invalidateMetadata(actor.workspaceId);
  return (await getObject(actor.workspaceId, objectKey)).fields.find((f) => f.key === parsed.key)!;
}

export const fieldPatchSchema = patchSchema(fieldInputSchema.omit({ key: true, type: true }));

export async function updateField(actor: Actor, objectKey: string, fieldKey: string, patch: z.input<typeof fieldPatchSchema>) {
  assertCan(actor, "schema.manage");
  const obj = await getObject(actor.workspaceId, objectKey);
  const field = obj.fields.find((f) => f.key === fieldKey);
  if (!field) throw notFound(`Field '${fieldKey}'`);
  const parsed = fieldPatchSchema.parse(patch);
  if (Object.keys(parsed).length) await db.update(fields).set(parsed).where(and(eq(fields.id, field.id), eq(fields.workspaceId, actor.workspaceId)));
  invalidateMetadata(actor.workspaceId);
  return (await getObject(actor.workspaceId, objectKey)).fields.find((f) => f.key === fieldKey)!;
}

export async function deleteField(actor: Actor, objectKey: string, fieldKey: string) {
  assertCan(actor, "schema.manage");
  const obj = await getObject(actor.workspaceId, objectKey);
  const field = obj.fields.find((f) => f.key === fieldKey);
  if (!field) throw notFound(`Field '${fieldKey}'`);
  if (field.isSystem || field.key === obj.primaryField) throw new AppError("bad_request", "System and primary fields cannot be deleted");
  await db.delete(fields).where(eq(fields.id, field.id));
  invalidateMetadata(actor.workspaceId);
}
