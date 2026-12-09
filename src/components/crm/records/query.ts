import type { FieldDef, FilterOp, ObjectDef } from "@/lib/types";

const sys = (key: string, label: string, type: FieldDef["type"], position: number): FieldDef => ({
  id: `sys-${key}`,
  key,
  label,
  type,
  config: {},
  required: false,
  isUnique: false,
  isSystem: true,
  showInTable: false,
  position,
});

/** Columns that live on the record itself, not in `data`. */
export const SYSTEM_FIELDS: FieldDef[] = [
  sys("ownerId", "Owner", "user", 10_000),
  sys("createdAt", "Created", "datetime", 10_001),
  sys("updatedAt", "Updated", "datetime", 10_002),
];

export const allFields = (object: ObjectDef) => [...[...object.fields].sort((a, b) => a.position - b.position), ...SYSTEM_FIELDS];

export const OP_LABEL: Record<FilterOp, string> = {
  eq: "is",
  neq: "is not",
  contains: "contains",
  not_contains: "does not contain",
  in: "is any of",
  nin: "is none of",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  is_empty: "is empty",
  not_empty: "is not empty",
  due_today: "is due today",
  overdue: "is overdue",
};

export function opsFor(field: FieldDef): FilterOp[] {
  switch (field.type) {
    case "number":
    case "currency":
      return ["eq", "neq", "gt", "gte", "lt", "lte", "is_empty", "not_empty"];
    case "date":
    case "datetime":
      return field.key === "createdAt" || field.key === "updatedAt"
        ? ["gte", "lte", "gt", "lt", "eq", "is_empty", "not_empty"]
        : ["gte", "lte", "gt", "lt", "eq", "due_today", "overdue", "is_empty", "not_empty"];
    case "select":
    case "stage":
    case "user":
    case "multiselect":
      return ["in", "nin", "is_empty", "not_empty"];
    case "boolean":
      return ["eq"];
    case "relation":
      return ["eq", "is_empty", "not_empty"];
    default:
      return ["contains", "not_contains", "eq", "neq", "is_empty", "not_empty"];
  }
}

export const opNeedsValue = (op: FilterOp) => !["is_empty", "not_empty", "due_today", "overdue"].includes(op);

export const parseSort = (sort: string | undefined | null) => {
  if (!sort) return null;
  const [field, dir] = sort.split(":");
  return { field, dir: dir === "asc" ? ("asc" as const) : ("desc" as const) };
};
