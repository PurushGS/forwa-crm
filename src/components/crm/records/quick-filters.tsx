"use client";

import type { ObjectDef, ViewFilter } from "@/lib/types";
import { cn } from "@/lib/utils";

/** One-click filters shown above a list when the object has the field they need. Add new chips here. */
export const QUICK_FILTERS: { key: string; label: string; title: string; field: string; filter: ViewFilter }[] = [
  { key: "untouched", label: "Untouched", title: "No outbound call, WhatsApp, email or meeting by the owner yet", field: "first_touch_at", filter: { field: "first_touch_at", op: "is_empty" } },
];

const same = (a: ViewFilter, b: ViewFilter) => a.field === b.field && a.op === b.op && JSON.stringify(a.value ?? null) === JSON.stringify(b.value ?? null);

export function QuickFilters({ object, filters, onChange }: { object: ObjectDef; filters: ViewFilter[]; onChange: (f: ViewFilter[]) => void }) {
  const chips = QUICK_FILTERS.filter((q) => object.fields.some((f) => f.key === q.field));
  if (!chips.length) return null;
  return (
    <div className="flex items-center gap-1.5">
      {chips.map((q) => {
        const active = filters.some((f) => same(f, q.filter));
        return (
          <button
            key={q.key}
            title={q.title}
            aria-pressed={active}
            onClick={() => onChange(active ? filters.filter((f) => !same(f, q.filter)) : [...filters, q.filter])}
            className={cn(
              "h-7 rounded-full border px-3 text-[12.5px] transition-colors",
              active ? "border-accent/40 bg-accent-soft font-medium text-fg" : "border-border text-fg-muted hover:bg-hover hover:text-fg",
            )}
          >
            {q.label}
          </button>
        );
      })}
    </div>
  );
}
