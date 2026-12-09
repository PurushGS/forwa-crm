"use client";

import { AlarmClock, BellOff, MessageCircleOff } from "lucide-react";
import type { CrmRecord, ObjectDef } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";
import { fieldOf, followUpLabel, isDnd, SF } from "./sales";

/** Prominent "Do not disturb" marker for list rows and the record header. */
export function DndBadge({ size = "sm", className }: { size?: "sm" | "md"; className?: string }) {
  return (
    <span
      title="Do not disturb: no promotional calls or messages"
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md bg-danger font-semibold tracking-wide text-white",
        size === "sm" ? "h-[18px] px-1.5 text-[10.5px]" : "h-6 px-2 text-[12px]",
        className,
      )}
    >
      <BellOff className={size === "sm" ? "size-2.5" : "size-3"} />
      DND
    </span>
  );
}

export function FollowUpBadge({ value }: { value: unknown }) {
  const f = followUpLabel(value);
  if (!f) return null;
  return (
    <span
      title={formatDateTime(String(value))}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12.5px] font-medium tabular-nums",
        f.overdue ? "border-danger/40 bg-danger-soft text-danger" : f.today ? "border-warning/40 bg-warning-soft text-warning" : "border-border text-fg-muted",
      )}
    >
      <AlarmClock className="size-3.5" />
      Follow-up: {f.text}
      {f.overdue && <span className="font-semibold">· overdue</span>}
    </span>
  );
}

/** Header strip for the record page: DND, follow-up time and consent hints. Renders nothing for objects without the fields. */
export function SalesHeaderBadges({ object, record }: { object: ObjectDef; record: CrmRecord }) {
  const dnd = fieldOf(object, SF.dnd) && isDnd(record);
  const waOptOut = fieldOf(object, SF.whatsappOptIn) && record.data[SF.whatsappOptIn] === false;
  const followUp = fieldOf(object, SF.nextFollowUpAt) ? record.data[SF.nextFollowUpAt] : null;
  if (!dnd && !waOptOut && !followUp) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {dnd && <DndBadge size="md" />}
      {dnd && <span className="text-[12.5px] text-danger">On DND: WhatsApp is blocked. Call only for service or transactional reasons.</span>}
      {followUp ? <FollowUpBadge value={followUp} /> : null}
      {waOptOut && !dnd && (
        <span className="inline-flex items-center gap-1 text-[12px] text-fg-subtle" title="whatsapp_opt_in is off">
          <MessageCircleOff className="size-3.5" /> Not opted in to WhatsApp
        </span>
      )}
    </div>
  );
}
