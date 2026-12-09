"use client";

import { useState } from "react";
import { Check, ExternalLink, Mail, Phone } from "lucide-react";
import { Avatar, Badge, Checkbox, Input, Select, Textarea, toTone, toneFor } from "@/components/ui";
import { api } from "@/lib/api-client";
import type { CrmRecord, FieldDef, FieldOption, FieldType } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { cn, formatDate, formatDateTime, formatPhone } from "@/lib/utils";
import { useApp } from "./app-context";

export const isEmpty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

export const optionFor = (field: FieldDef, value: unknown): FieldOption | undefined =>
  field.config.options?.find((o) => o.value === value);

export function OptionBadge({ field, value }: { field: FieldDef; value: unknown }) {
  const opt = optionFor(field, value);
  const label = opt?.label ?? String(value);
  return (
    <Badge tone={opt?.color ? toTone(opt.color) : toneFor(String(value))} dot={field.type === "stage"}>
      {label}
    </Badge>
  );
}

/** Display title for a record: its object's primary field, falling back to common keys. */
export function recordTitle(record: Pick<CrmRecord, "data" | "id">, primaryField = "name") {
  const d = record.data ?? {};
  const v = d[primaryField] ?? d.name ?? d.title ?? d.email ?? d.phone;
  return isEmpty(v) ? "Untitled" : String(v);
}

function RelationValue({ field, value }: { field: FieldDef; value: string }) {
  const { objectByKey } = useApp();
  const target = field.config.targetObject ?? "";
  const { data } = useApi(target && value ? `record:${target}:${value}` : null, () => api.records.get(target, value).then((r) => r.data));
  const obj = objectByKey(target);
  return (
    <a href={`/o/${target}/${value}`} className="truncate text-accent hover:underline" onClick={(e) => e.stopPropagation()}>
      {data ? recordTitle(data, obj?.primaryField) : value.slice(0, 8)}
    </a>
  );
}

/** Read-only rendering of a field value. Used by tables, boards, detail panels and audit diffs. */
export function FieldValue({ field, value, compact }: { field: FieldDef; value: unknown; compact?: boolean }) {
  const { userById } = useApp();
  if (isEmpty(value)) return <span className="text-fg-subtle">—</span>;
  const v = value as never;
  switch (field.type) {
    case "select":
    case "stage":
      return <OptionBadge field={field} value={v} />;
    case "multiselect": {
      const arr = Array.isArray(value) ? value : [value];
      return (
        <span className="flex flex-wrap gap-1">
          {arr.map((x) => (
            <OptionBadge key={String(x)} field={field} value={x} />
          ))}
        </span>
      );
    }
    case "boolean":
      return value ? <Check className="size-4 text-success" /> : <span className="text-fg-subtle">No</span>;
    case "email":
      return (
        <a href={`mailto:${v}`} onClick={(e) => e.stopPropagation()} className="inline-flex min-w-0 items-center gap-1 text-fg hover:text-accent">
          {!compact && <Mail className="size-3 shrink-0 text-fg-subtle" />}
          <span className="truncate">{String(v)}</span>
        </a>
      );
    case "phone":
      return (
        <a href={`tel:${v}`} onClick={(e) => e.stopPropagation()} className="inline-flex min-w-0 items-center gap-1 text-fg tabular-nums hover:text-accent">
          {!compact && <Phone className="size-3 shrink-0 text-fg-subtle" />}
          <span className="truncate">{formatPhone(String(v))}</span>
        </a>
      );
    case "url":
      return (
        <a href={String(v)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex min-w-0 items-center gap-1 text-accent hover:underline">
          <span className="truncate">{String(v).replace(/^https?:\/\//, "")}</span>
          <ExternalLink className="size-3 shrink-0" />
        </a>
      );
    case "number":
      return <span className="tabular-nums">{Number(v).toLocaleString()}</span>;
    case "currency":
      return (
        <span className="tabular-nums">
          {new Intl.NumberFormat(undefined, { style: "currency", currency: field.config.currency ?? "INR", maximumFractionDigits: 0 }).format(Number(v))}
        </span>
      );
    case "date":
      return <span className="tabular-nums">{formatDate(String(v))}</span>;
    case "datetime":
      return <span className="tabular-nums">{formatDateTime(String(v))}</span>;
    case "user": {
      const u = userById(String(v));
      return (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Avatar name={u?.name} size="sm" />
          <span className="truncate">{u?.name ?? "Unknown"}</span>
        </span>
      );
    }
    case "relation":
      return <RelationValue field={field} value={String(v)} />;
    case "textarea":
      return <span className={cn(compact ? "line-clamp-1" : "whitespace-pre-wrap")}>{String(v)}</span>;
    default:
      return <span className="truncate">{String(v)}</span>;
  }
}

function RelationInput({ field, value, onChange }: { field: FieldDef; value: string; onChange: (v: string | null) => void }) {
  const target = field.config.targetObject ?? "";
  const { objectByKey } = useApp();
  const obj = objectByKey(target);
  const [q, setQ] = useState("");
  const { data } = useApi(target ? `relpick:${target}:${q}` : null, () => api.records.list(target, { q, pageSize: 20 }).then((r) => r.data));
  return (
    <div className="space-y-1">
      <Input placeholder={`Search ${obj?.pluralLabel ?? target}…`} value={q} onChange={(e) => setQ(e.target.value)} />
      <Select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">— None —</option>
        {value && !data?.some((r) => r.id === value) && <option value={value}>Current ({value.slice(0, 8)})</option>}
        {data?.map((r) => (
          <option key={r.id} value={r.id}>
            {recordTitle(r, obj?.primaryField)}
          </option>
        ))}
      </Select>
    </div>
  );
}

const toDateInput = (v: unknown) => (typeof v === "string" ? v.slice(0, 10) : "");
const toDateTimeInput = (v: unknown) => {
  if (typeof v !== "string" || !v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Editable control for a field value. Emits normalized values (numbers as numbers, empty as null). */
export function FieldInput({
  field,
  value,
  onChange,
  autoFocus,
  className,
}: {
  field: FieldDef;
  value: unknown;
  onChange: (v: unknown) => void;
  autoFocus?: boolean;
  className?: string;
}) {
  const { users } = useApp();
  const str = isEmpty(value) ? "" : String(value);
  const common = { autoFocus, className };
  switch (field.type) {
    case "textarea":
      return <Textarea {...common} value={str} onChange={(e) => onChange(e.target.value || null)} rows={3} />;
    case "number":
    case "currency":
      return (
        <Input
          {...common}
          type="number"
          inputMode="decimal"
          value={str}
          onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        />
      );
    case "boolean":
      return (
        <label className="flex h-8 items-center gap-2 text-[13px]">
          <Checkbox checked={!!value} onChange={(e) => onChange(e.target.checked)} />
          {value ? "Yes" : "No"}
        </label>
      );
    case "date":
      return <Input {...common} type="date" value={toDateInput(value)} onChange={(e) => onChange(e.target.value || null)} />;
    case "datetime":
      return (
        <Input
          {...common}
          type="datetime-local"
          value={toDateTimeInput(value)}
          onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : null)}
        />
      );
    case "select":
    case "stage":
      return (
        <Select {...common} value={str} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">—</option>
          {field.config.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      );
    case "multiselect": {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className={cn("flex flex-wrap gap-1", className)}>
          {field.config.options?.map((o) => {
            const on = arr.includes(o.value);
            return (
              <button
                type="button"
                key={o.value}
                onClick={() => onChange(on ? arr.filter((x) => x !== o.value) : [...arr, o.value])}
                className={cn("rounded-md transition-opacity", !on && "opacity-40 hover:opacity-70")}
              >
                <OptionBadge field={field} value={o.value} />
              </button>
            );
          })}
        </div>
      );
    }
    case "user":
      return (
        <Select {...common} value={str} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">— Unassigned —</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
      );
    case "relation":
      return <RelationInput field={field} value={str} onChange={onChange} />;
    default: {
      const type: Partial<Record<FieldType, string>> = { email: "email", phone: "tel", url: "url" };
      return <Input {...common} type={type[field.type] ?? "text"} value={str} onChange={(e) => onChange(e.target.value || null)} />;
    }
  }
}

export function OwnerSelect({ value, onChange, className, allowEmpty = true }: { value: string | null | undefined; onChange: (v: string | null) => void; className?: string; allowEmpty?: boolean }) {
  const { users } = useApp();
  return (
    <Select className={className} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
      {allowEmpty && <option value="">— Unassigned —</option>}
      {users.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name}
        </option>
      ))}
    </Select>
  );
}

/** Ordered list of fields for an object. */
export const sortedFields = (fields: FieldDef[]) => [...fields].sort((a, b) => a.position - b.position);

export const stageField = (fields: FieldDef[]) => fields.find((f) => f.type === "stage");
