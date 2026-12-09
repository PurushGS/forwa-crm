import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Tabs<T extends string>({
  value,
  onChange,
  items,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode; icon?: ReactNode; count?: number }[];
  className?: string;
}) {
  return (
    <div role="tablist" className={cn("flex items-center gap-1 border-b border-border", className)}>
      {items.map((it) => (
        <button
          key={it.value}
          role="tab"
          aria-selected={value === it.value}
          onClick={() => onChange(it.value)}
          className={cn(
            "relative -mb-px flex h-9 items-center gap-1.5 px-2.5 text-[13px] font-medium transition-colors",
            value === it.value ? "text-fg after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-accent" : "text-fg-muted hover:text-fg",
          )}
        >
          {it.icon}
          {it.label}
          {it.count !== undefined && <span className="rounded bg-surface-2 px-1 text-[11px] text-fg-muted">{it.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode; title?: string }[];
}) {
  return (
    <div className="inline-flex h-8 items-center rounded-lg border border-border bg-surface-2 p-0.5">
      {items.map((it) => (
        <button
          key={it.value}
          title={it.title}
          onClick={() => onChange(it.value)}
          className={cn(
            "flex h-full items-center gap-1 rounded-md px-2 text-[13px] font-medium transition-colors",
            value === it.value ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg",
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
