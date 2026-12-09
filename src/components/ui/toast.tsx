"use client";

import { useSyncExternalStore } from "react";
import { CheckCircle2, Info, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

type ToastItem = { id: number; message: string; tone: "success" | "error" | "info" };

let items: ToastItem[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function push(message: string, tone: ToastItem["tone"]) {
  const id = ++seq;
  items = [...items, { id, message, tone }].slice(-4);
  emit();
  setTimeout(() => {
    items = items.filter((t) => t.id !== id);
    emit();
  }, tone === "error" ? 6000 : 3500);
}

export const toast = {
  success: (m: string) => push(m, "success"),
  error: (m: string) => push(m, "error"),
  info: (m: string) => push(m, "info"),
};

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

export function Toaster() {
  const list = useSyncExternalStore(subscribe, () => items, () => items);
  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex w-80 -translate-x-1/2 flex-col items-stretch gap-2">
      {list.map((t) => (
        <div
          key={t.id}
          role="status"
          className="animate-pop-in pointer-events-auto flex items-start gap-2.5 rounded-lg border border-border bg-surface px-3 py-2.5 text-[13px] shadow-pop"
        >
          {t.tone === "success" && <CheckCircle2 className="mt-px size-4 shrink-0 text-success" />}
          {t.tone === "error" && <XCircle className="mt-px size-4 shrink-0 text-danger" />}
          {t.tone === "info" && <Info className="mt-px size-4 shrink-0 text-accent" />}
          <span className={cn("leading-snug", t.tone === "error" && "text-fg")}>{t.message}</span>
        </div>
      ))}
    </div>
  );
}
