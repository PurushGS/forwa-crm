"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { Avatar, Skeleton } from "@/components/ui";
import type { CrmRecord, FieldDef, ObjectDef, ViewSort } from "@/lib/types";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";
import { FieldValue, recordTitle } from "../fields";
import { firstOfType, QuickActions } from "../quick-actions";
import { DndBadge } from "../sales/badges";
import { followUpLabel, isDnd, SF } from "../sales/sales";
import { allFields } from "./query";

function Cell({ field, record }: { field: FieldDef; record: CrmRecord }) {
  if (field.key === "ownerId")
    return record.owner ? (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <Avatar name={record.owner.name} />
        <span className="truncate">{record.owner.name}</span>
      </span>
    ) : (
      <span className="text-fg-subtle">Unassigned</span>
    );
  if (field.key === "createdAt" || field.key === "updatedAt") {
    const v = record[field.key];
    return (
      <span className="text-fg-muted tabular-nums" title={formatDateTime(v)}>
        {timeAgo(v)}
      </span>
    );
  }
  if (field.key === SF.nextFollowUpAt && field.type === "datetime") {
    const f = followUpLabel(record.data[field.key]);
    if (f)
      return (
        <span className={cn("tabular-nums", f.overdue ? "font-medium text-danger" : f.today ? "font-medium text-warning" : "")} title={formatDateTime(String(record.data[field.key]))}>
          {f.text}
        </span>
      );
  }
  return <FieldValue field={field} value={record.data[field.key]} compact />;
}

const widthFor = (f: FieldDef) => {
  switch (f.type) {
    case "email":
    case "url":
      return "min-w-56";
    case "textarea":
      return "min-w-64 max-w-80";
    case "boolean":
      return "min-w-20";
    case "phone":
    case "date":
    case "number":
    case "currency":
      return "min-w-32";
    default:
      return "min-w-36";
  }
};

export function DataTable({
  object,
  records,
  columns,
  loading,
  sort,
  onSort,
  pageSize,
}: {
  object: ObjectDef;
  records: CrmRecord[];
  columns: string[];
  loading: boolean;
  sort: ViewSort | null;
  onSort: (s: ViewSort | null) => void;
  pageSize: number;
}) {
  const router = useRouter();
  const fields = allFields(object);
  const primary = fields.find((f) => f.key === object.primaryField) ?? fields[0];
  const cols = columns.map((k) => fields.find((f) => f.key === k)).filter((f): f is FieldDef => !!f && f.key !== primary?.key);

  const toggleSort = (key: string) => {
    if (sort?.field !== key) onSort({ field: key, dir: "asc" });
    else if (sort.dir === "asc") onSort({ field: key, dir: "desc" });
    else onSort(null);
  };

  const header = (f: FieldDef, extra?: string) => (
    <th key={f.key} className={cn("h-9 border-b border-border px-3 text-left font-medium whitespace-nowrap", extra)}>
      <button onClick={() => toggleSort(f.key)} className="inline-flex items-center gap-1 text-[12px] text-fg-muted hover:text-fg">
        {f.label}
        {sort?.field === f.key && (sort.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
      </button>
    </th>
  );

  return (
    <table className="w-full border-separate border-spacing-0 text-[13px]">
      <thead className="sticky top-0 z-10 bg-surface">
        <tr>
          {primary && header(primary, "sticky left-0 z-20 bg-surface min-w-64 pl-5")}
          {cols.map((f) => header(f))}
        </tr>
      </thead>
      <tbody>
        {loading &&
          records.length === 0 &&
          Array.from({ length: Math.min(pageSize, 12) }).map((_, i) => (
            <tr key={i}>
              <td className="h-11 border-b border-border pr-3 pl-5">
                <Skeleton className="h-4 w-40" />
              </td>
              {cols.map((c) => (
                <td key={c.key} className="border-b border-border px-3">
                  <Skeleton className="h-4 w-24" />
                </td>
              ))}
            </tr>
          ))}
        {records.map((r) => {
          return (
            <tr key={r.id} onClick={() => router.push(`/o/${object.key}/${r.id}`)} className="group cursor-pointer">
              <td className="sticky left-0 z-[5] h-11 border-b border-border bg-surface pr-3 pl-5 group-hover:bg-hover">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-medium">{recordTitle(r, object.primaryField)}</span>
                    {isDnd(r) && <DndBadge />}
                  </span>
                  <span className="opacity-0 transition-opacity group-hover:opacity-100">
                    <QuickActions phone={firstOfType(r.data, object.fields, "phone")} email={firstOfType(r.data, object.fields, "email")} dnd={isDnd(r)} />
                  </span>
                </div>
              </td>
              {cols.map((f) => (
                <td key={f.key} className={cn("border-b border-border px-3 group-hover:bg-hover", widthFor(f))}>
                  <div className="flex max-w-80 min-w-0 items-center overflow-hidden">
                    <Cell field={f} record={r} />
                  </div>
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
