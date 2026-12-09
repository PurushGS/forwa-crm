"use client";

import { useState } from "react";
import { Filter, Plus, X } from "lucide-react";
import { Button, Input, MenuItem, Popover, Select } from "@/components/ui";
import type { FieldDef, FilterOp, ObjectDef, ViewFilter } from "@/lib/types";
import { cn, formatDate } from "@/lib/utils";
import { useApp } from "../app-context";
import { FieldInput } from "../fields";
import { allFields, OP_LABEL, opNeedsValue, opsFor } from "./query";

function ValueEditor({ field, op, value, onChange }: { field: FieldDef; op: FilterOp; value: unknown; onChange: (v: unknown) => void }) {
  const { users } = useApp();
  if (!opNeedsValue(op)) return null;
  if (op === "in" || op === "nin") {
    const options =
      field.type === "user" ? users.map((u) => ({ value: u.id, label: u.name })) : (field.config.options ?? []).map((o) => ({ value: o.value, label: o.label }));
    const arr = Array.isArray(value) ? (value as string[]) : [];
    return (
      <div className="scrollbar-thin max-h-56 space-y-px overflow-y-auto">
        {options.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-hover">
            <input
              type="checkbox"
              className="accent-[var(--accent)]"
              checked={arr.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...arr, o.value] : arr.filter((x) => x !== o.value))}
            />
            {o.label}
          </label>
        ))}
      </div>
    );
  }
  if (field.type === "datetime") {
    return <Input type="date" value={typeof value === "string" ? value.slice(0, 10) : ""} onChange={(e) => onChange(e.target.value || null)} />;
  }
  return <FieldInput field={{ ...field, type: field.type === "textarea" ? "text" : field.type }} value={value} onChange={onChange} autoFocus />;
}

export function describeFilter(f: ViewFilter, field: FieldDef | undefined, userName: (id: string) => string) {
  if (!field) return `${f.field} ${OP_LABEL[f.op]}`;
  if (!opNeedsValue(f.op)) return `${field.label} ${OP_LABEL[f.op]}`;
  const fmt = (v: unknown) => {
    if (field.type === "user") return userName(String(v));
    const opt = field.config.options?.find((o) => o.value === v);
    if (opt) return opt.label;
    if (field.type === "date" || field.type === "datetime") return formatDate(String(v));
    if (typeof v === "boolean") return v ? "Yes" : "No";
    return String(v);
  };
  const val = Array.isArray(f.value) ? f.value.map(fmt).join(", ") : fmt(f.value);
  return `${field.label} ${OP_LABEL[f.op]} ${val}`;
}

function FilterEditor({ object, initial, onApply, onCancel }: { object: ObjectDef; initial?: ViewFilter; onApply: (f: ViewFilter) => void; onCancel: () => void }) {
  const fields = allFields(object);
  const [fieldKey, setFieldKey] = useState(initial?.field ?? "");
  const field = fields.find((f) => f.key === fieldKey);
  const [op, setOp] = useState<FilterOp>(initial?.op ?? (field ? opsFor(field)[0] : "contains"));
  const [value, setValue] = useState<unknown>(initial?.value ?? null);

  if (!field) {
    return (
      <div className="scrollbar-thin max-h-72 w-56 overflow-y-auto">
        {fields.map((f) => (
          <MenuItem
            key={f.key}
            onClick={() => {
              setFieldKey(f.key);
              setOp(opsFor(f)[0]);
              setValue(f.type === "boolean" ? true : null);
            }}
          >
            {f.label}
          </MenuItem>
        ))}
      </div>
    );
  }

  const valid = !opNeedsValue(op) || (Array.isArray(value) ? value.length > 0 : value !== null && value !== "" && value !== undefined);
  return (
    <form
      className="w-72 space-y-2 p-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onApply({ field: field.key, op, value: opNeedsValue(op) ? value : undefined });
      }}
    >
      <div className="flex items-center gap-2">
        <span className="truncate text-[13px] font-medium">{field.label}</span>
        <Select
          className="flex-1"
          value={op}
          onChange={(e) => {
            const next = e.target.value as FilterOp;
            if ((next === "in" || next === "nin") !== (op === "in" || op === "nin")) setValue(null);
            setOp(next);
          }}
        >
          {opsFor(field).map((o) => (
            <option key={o} value={o}>
              {OP_LABEL[o]}
            </option>
          ))}
        </Select>
      </div>
      <ValueEditor field={field} op={op} value={value} onChange={setValue} />
      <div className="flex justify-end gap-1.5 pt-1">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={!valid}>
          Apply
        </Button>
      </div>
    </form>
  );
}

export function FilterBar({ object, filters, onChange }: { object: ObjectDef; filters: ViewFilter[]; onChange: (f: ViewFilter[]) => void }) {
  const { userById } = useApp();
  const fields = allFields(object);
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const userName = (id: string) => userById(id)?.name ?? "Unknown";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {filters.map((f, i) => (
        <Popover
          key={i}
          open={editing === i}
          onOpenChange={(o) => setEditing(o ? i : null)}
          trigger={({ toggle }) => (
            <span className="inline-flex h-7 items-center rounded-md border border-accent/30 bg-accent-soft text-[12.5px] text-fg">
              <button onClick={toggle} className="max-w-72 truncate pr-1 pl-2">
                {describeFilter(f, fields.find((x) => x.key === f.field), userName)}
              </button>
              <button
                onClick={() => onChange(filters.filter((_, j) => j !== i))}
                className="flex h-full items-center rounded-r-md px-1.5 text-fg-muted hover:bg-accent/10 hover:text-fg"
                aria-label="Remove filter"
              >
                <X className="size-3" />
              </button>
            </span>
          )}
        >
          <FilterEditor
            object={object}
            initial={f}
            onCancel={() => setEditing(null)}
            onApply={(nf) => {
              onChange(filters.map((x, j) => (j === i ? nf : x)));
              setEditing(null);
            }}
          />
        </Popover>
      ))}
      <Popover
        open={editing === "new"}
        onOpenChange={(o) => setEditing(o ? "new" : null)}
        trigger={({ toggle }) => (
          <Button size="sm" variant={filters.length ? "ghost" : "secondary"} onClick={toggle} className={cn(filters.length && "text-fg-muted")}>
            {filters.length ? <Plus className="size-3.5" /> : <Filter className="size-3.5" />}
            {filters.length ? "Add" : "Filter"}
          </Button>
        )}
      >
        <FilterEditor
          object={object}
          onCancel={() => setEditing(null)}
          onApply={(nf) => {
            onChange([...filters, nf]);
            setEditing(null);
          }}
        />
      </Popover>
      {filters.length > 1 && (
        <Button size="sm" variant="ghost" onClick={() => onChange([])}>
          Clear
        </Button>
      )}
    </div>
  );
}
