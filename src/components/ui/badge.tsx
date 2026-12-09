import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** Named palette shared by select/stage options, objects and badges. */
export const TONES = ["slate", "teal", "blue", "indigo", "violet", "pink", "red", "orange", "amber", "green"] as const;
export type Tone = (typeof TONES)[number];

const toneClass: Record<Tone, string> = {
  slate: "bg-stone-100 text-stone-700 ring-stone-200 dark:bg-stone-800/60 dark:text-stone-300 dark:ring-stone-700",
  teal: "bg-teal-50 text-teal-800 ring-teal-200 dark:bg-teal-900/40 dark:text-teal-300 dark:ring-teal-800",
  blue: "bg-sky-50 text-sky-800 ring-sky-200 dark:bg-sky-900/40 dark:text-sky-300 dark:ring-sky-800",
  indigo: "bg-indigo-50 text-indigo-800 ring-indigo-200 dark:bg-indigo-900/40 dark:text-indigo-300 dark:ring-indigo-800",
  violet: "bg-violet-50 text-violet-800 ring-violet-200 dark:bg-violet-900/40 dark:text-violet-300 dark:ring-violet-800",
  pink: "bg-pink-50 text-pink-800 ring-pink-200 dark:bg-pink-900/40 dark:text-pink-300 dark:ring-pink-800",
  red: "bg-red-50 text-red-800 ring-red-200 dark:bg-red-900/40 dark:text-red-300 dark:ring-red-800",
  orange: "bg-orange-50 text-orange-800 ring-orange-200 dark:bg-orange-900/40 dark:text-orange-300 dark:ring-orange-800",
  amber: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:ring-amber-800",
  green: "bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300 dark:ring-emerald-800",
};

export const dotClass: Record<Tone, string> = {
  slate: "bg-stone-400",
  teal: "bg-teal-500",
  blue: "bg-sky-500",
  indigo: "bg-indigo-500",
  violet: "bg-violet-500",
  pink: "bg-pink-500",
  red: "bg-red-500",
  orange: "bg-orange-500",
  amber: "bg-amber-500",
  green: "bg-emerald-500",
};

export const toTone = (color?: string | null): Tone => (TONES as readonly string[]).includes(color ?? "") ? (color as Tone) : "slate";

/** Deterministic tone for values without a configured color. */
export function toneFor(value: string): Tone {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return TONES[Math.abs(h) % TONES.length];
}

export function Badge({ tone = "slate", dot, className, children, ...props }: HTMLAttributes<HTMLSpanElement> & { tone?: Tone; dot?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-full items-center gap-1 truncate rounded-md px-1.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        toneClass[tone],
        className,
      )}
      {...props}
    >
      {dot && <span className={cn("size-1.5 shrink-0 rounded-full", dotClass[tone])} />}
      <span className="truncate">{children}</span>
    </span>
  );
}
