"use client";

import { Repeat } from "lucide-react";
import { Badge } from "@/components/ui";
import type { CrmRecord } from "@/lib/types";

/** F13: how many times this lead has enquired (missing = 1, i.e. never re-enquired). */
export const enquiryCount = (record: CrmRecord) => {
  const n = record.data.enquiry_count;
  return typeof n === "number" && n > 1 ? n : 1;
};

export function ReEnquiryBadge({ record, className }: { record: CrmRecord; className?: string }) {
  const n = enquiryCount(record);
  if (n < 2) return null;
  const at = record.data.last_enquiry_at;
  return (
    <Badge tone="amber" className={className} title={`Enquired ${n} times${typeof at === "string" ? `, last ${new Date(at).toLocaleString()}` : ""}`}>
      <Repeat className="inline size-3" /> Re-enquired ×{n}
    </Badge>
  );
}

/** Fields the server keeps read-only (F12/F13): counters always, first-touch attribution unless manager+. */
export function captureLocked(key: string, canReassign: boolean) {
  if (key === "enquiry_count" || key === "last_enquiry_at") return true;
  return key.startsWith("first_") && !canReassign;
}
