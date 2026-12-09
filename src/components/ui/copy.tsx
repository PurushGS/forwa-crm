"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

export function CopyButton({ value, className, label }: { value: string; className?: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(value).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className={cn("inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] text-fg-muted hover:bg-hover hover:text-fg", className)}
      aria-label="Copy"
    >
      {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
      {label && (copied ? "Copied" : label)}
    </button>
  );
}

/** Monospace value with a copy button. */
export function CopyField({ value, className }: { value: string; className?: string }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-1 rounded-lg border border-border bg-bg pl-3", className)}>
      <code className="min-w-0 flex-1 truncate py-1.5 font-mono text-[12.5px]">{value}</code>
      <CopyButton value={value} />
    </div>
  );
}

export function CodeBlock({ code, className }: { code: string; className?: string }) {
  return (
    <div className={cn("relative rounded-lg border border-border bg-bg", className)}>
      <CopyButton value={code} className="absolute top-1.5 right-1.5" />
      <pre className="scrollbar-thin overflow-x-auto p-3 pr-12 font-mono text-[12px] leading-relaxed">{code}</pre>
    </div>
  );
}
