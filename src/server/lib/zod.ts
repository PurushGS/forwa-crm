import { z } from "zod";

type NoDefault<T> = T extends z.ZodDefault<infer I> ? NoDefault<I> : T extends z.ZodPrefault<infer I> ? NoDefault<I> : T;
export type PatchShape<T extends z.ZodRawShape> = { [K in keyof T]: z.ZodOptional<NoDefault<T[K]>> };

function stripDefault(t: z.ZodType): z.ZodType {
  if (t instanceof z.ZodDefault || t instanceof z.ZodPrefault) return stripDefault(t.unwrap() as z.ZodType);
  return t;
}

/**
 * Schema for partial updates. Zod v4's `.partial()` still applies `.default()` values to omitted keys,
 * which turns every PATCH into "reset what the caller did not send". This strips the top-level defaults
 * so an omitted key stays omitted. Use it for every PATCH body instead of `.partial()`.
 */
export function patchSchema<T extends z.ZodRawShape>(schema: z.ZodObject<T>): z.ZodObject<PatchShape<T>> {
  const shape = Object.fromEntries(Object.entries(schema.shape).map(([k, v]) => [k, stripDefault(v as z.ZodType).optional()]));
  return z.object(shape) as unknown as z.ZodObject<PatchShape<T>>;
}
