import type { CrmRecord, FieldDef, ObjectDef, ViewFilter } from "@/lib/types";

/** Field keys provisioned by the sales-flow system fields (server: src/server/modules/sales/fields.ts). */
export const SF = {
  lastDisposition: "last_disposition",
  nextFollowUpAt: "next_follow_up_at",
  lostReason: "lost_reason",
  lostReasonNote: "lost_reason_note",
  dnd: "dnd",
  whatsappOptIn: "whatsapp_opt_in",
  emailOptOut: "email_opt_out",
} as const;

export const CALL_BACK = "call_back_requested";

export const fieldOf = (object: ObjectDef, key: string): FieldDef | undefined => object.fields.find((f) => f.key === key);

/** The browser's zone, sent as `tz` so "today" is the counsellor's day. */
export const browserTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
};

export const isDnd = (record: Pick<CrmRecord, "data">) => record.data[SF.dnd] === true;

/** "today 4:30 PM", "tomorrow 10:00 AM", "Mon 12 Jan, 10:00 AM"; overdue once the time has passed. */
export function followUpLabel(iso: unknown, now = new Date()): { text: string; overdue: boolean; today: boolean } | null {
  if (typeof iso !== "string" || !iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(at) - day(now)) / 86_400_000);
  const rel = diff === 0 ? "today" : diff === 1 ? "tomorrow" : diff === -1 ? "yesterday" : at.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return { text: `${rel} ${time}`, overdue: at.getTime() < now.getTime(), today: diff === 0 };
}

/** Datetime-local input value for a Date in the browser's zone. */
export function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** One-tap follow-up presets for the Log call composer. */
export function followUpPresets(now = new Date()): { label: string; at: Date }[] {
  const at = (days: number, h: number, m = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(h, m, 0, 0);
    return d;
  };
  const inTwoHours = new Date(now.getTime() + 2 * 3_600_000);
  inTwoHours.setMinutes(inTwoHours.getMinutes() < 30 ? 30 : 60, 0, 0);
  return [
    { label: "In 2 hours", at: inTwoHours },
    { label: "This evening", at: at(0, 18) },
    { label: "Tomorrow 10 AM", at: at(1, 10) },
    { label: "In 3 days", at: at(3, 10) },
  ].filter((p) => p.at.getTime() > now.getTime());
}

export type QuickFilter = { key: string; label: string; filters: ViewFilter[] };

/** List quick filters, computed server-side in the browser's zone (see `tz`). */
export function quickFilters(object: ObjectDef): QuickFilter[] {
  const out: QuickFilter[] = [];
  if (fieldOf(object, SF.nextFollowUpAt)) {
    out.push(
      { key: "due_today", label: "Due today", filters: [{ field: SF.nextFollowUpAt, op: "due_today" }] },
      { key: "overdue", label: "Overdue", filters: [{ field: SF.nextFollowUpAt, op: "overdue" }] },
      { key: "no_follow_up", label: "No follow-up", filters: [{ field: SF.nextFollowUpAt, op: "is_empty" }] },
    );
  }
  // "Untouched" = never had a call logged (no disposition yet).
  if (fieldOf(object, SF.lastDisposition)) out.push({ key: "untouched", label: "Untouched", filters: [{ field: SF.lastDisposition, op: "is_empty" }] });
  return out;
}
