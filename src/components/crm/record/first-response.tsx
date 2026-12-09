"use client";

import { Timer } from "lucide-react";
import { Badge } from "@/components/ui";
import type { CrmRecord, ObjectDef } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

/** 45s, 12m, 3h 5m, 2d 4h */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/** F7 header chip: "First response: 12m", or "Untouched" until the owner's first outbound activity. */
export function FirstResponse({ object, record }: { object: ObjectDef; record: CrmRecord }) {
  if (!object.fields.some((f) => f.key === "first_touch_at")) return null;
  const at = record.data.first_touch_at as string | undefined;
  const secs = record.data.first_response_seconds as number | undefined;
  if (!at) {
    return (
      <Badge tone="amber" title="No outbound call, WhatsApp, email or meeting by the owner yet">
        <Timer className="size-3" /> Untouched
      </Badge>
    );
  }
  return (
    <Badge tone="slate" title={`First touch ${formatDateTime(at)}`}>
      <Timer className="size-3" /> First response: {secs != null ? formatDuration(secs) : "—"}
    </Badge>
  );
}
