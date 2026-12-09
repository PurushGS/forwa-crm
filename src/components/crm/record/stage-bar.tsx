"use client";

import { Check } from "lucide-react";
import type { FieldDef } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Clickable pipeline: open stages in order, then won/lost outcomes. */
export function StageBar({ field, value, onChange, disabled }: { field: FieldDef; value: unknown; onChange: (v: string) => void; disabled?: boolean }) {
  const options = field.config.options ?? [];
  const open = options.filter((o) => (o.category ?? "open") === "open");
  const closed = options.filter((o) => o.category === "won" || o.category === "lost");
  const currentIdx = open.findIndex((o) => o.value === value);
  const current = options.find((o) => o.value === value);
  const isClosed = current?.category === "won" || current?.category === "lost";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-surface-2 p-0.5">
        {open.map((o, i) => {
          const done = !isClosed && currentIdx >= 0 && i < currentIdx;
          const active = o.value === value;
          return (
            <button
              key={o.value}
              disabled={disabled}
              onClick={() => onChange(o.value)}
              className={cn(
                "flex h-7 min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-2.5 text-[12.5px] font-medium whitespace-nowrap transition-colors",
                active && "bg-accent text-accent-fg shadow-sm",
                done && "text-accent",
                !active && !done && "text-fg-muted hover:bg-surface hover:text-fg",
                disabled && "cursor-default",
              )}
            >
              {done && <Check className="size-3" />}
              {o.label}
            </button>
          );
        })}
      </div>
      {closed.length > 0 && (
        <div className="flex gap-1">
          {closed.map((o) => {
            const active = o.value === value;
            const won = o.category === "won";
            return (
              <button
                key={o.value}
                disabled={disabled}
                onClick={() => onChange(o.value)}
                className={cn(
                  "h-8 rounded-lg border px-3 text-[12.5px] font-medium transition-colors",
                  active
                    ? won
                      ? "border-success bg-success text-white"
                      : "border-danger bg-danger text-white"
                    : won
                      ? "border-border text-success hover:bg-success-soft"
                      : "border-border text-danger hover:bg-danger-soft",
                )}
              >
                {o.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
