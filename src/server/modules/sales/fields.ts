import type { FieldOption } from "../../db/schema";
import type { FieldInput } from "../metadata/service";

/** Field keys owned by the sales-flow features (F8–F11). Option lists are editable metadata. */
export const F = {
  lastDisposition: "last_disposition",
  lastDispositionAt: "last_disposition_at",
  nextFollowUpAt: "next_follow_up_at",
  legacyFollowUp: "follow_up_date",
  lostReason: "lost_reason",
  lostReasonNote: "lost_reason_note",
  dnd: "dnd",
  whatsappOptIn: "whatsapp_opt_in",
  emailOptOut: "email_opt_out",
  consentUpdatedAt: "consent_updated_at",
  consentSource: "consent_source",
} as const;

export const CONSENT_FIELDS = [F.dnd, F.whatsappOptIn, F.emailOptOut] as const;

/** Disposition that needs a follow-up date, by its seeded value. */
export const CALL_BACK_DISPOSITION = "call_back_requested";
/** Disposition that also switches the lead to DND. */
export const DND_DISPOSITION = "dnd_requested";

const o = (value: string, label: string, color: string): FieldOption => ({ value, label, color });

export const DISPOSITIONS: FieldOption[] = [
  o("connected_interested", "Connected – interested", "green"),
  o("connected_not_interested", "Connected – not interested", "zinc"),
  o(CALL_BACK_DISPOSITION, "Call back requested", "amber"),
  o("rnr", "RNR (ringing, no response)", "slate"),
  o("busy", "Busy", "orange"),
  o("switched_off", "Switched off / unreachable", "slate"),
  o("wrong_number", "Wrong number", "red"),
  o("language_barrier", "Language barrier", "violet"),
  o(DND_DISPOSITION, "DND requested", "red"),
];

export const LOST_REASONS: FieldOption[] = [
  o("price", "Price", "amber"),
  o("chose_competitor", "Chose competitor", "red"),
  o("not_eligible", "Not eligible", "zinc"),
  o("timing", "Timing", "blue"),
  o("not_reachable", "Not reachable", "slate"),
  o("not_interested", "Not interested", "zinc"),
  o("duplicate", "Duplicate", "slate"),
  o("other", "Other", "zinc"),
];

export const LEAD_FIELDS: FieldInput[] = [
  { key: F.nextFollowUpAt, label: "Next Follow-up", type: "datetime" },
  { key: F.lastDisposition, label: "Last Disposition", type: "select", config: { options: DISPOSITIONS } },
  { key: F.lastDispositionAt, label: "Last Call At", type: "datetime", showInTable: false },
  { key: F.lostReason, label: "Lost Reason", type: "select", config: { options: LOST_REASONS }, showInTable: false },
  { key: F.lostReasonNote, label: "Lost Reason Note", type: "textarea", showInTable: false },
  { key: F.dnd, label: "DND", type: "boolean", showInTable: false },
  { key: F.whatsappOptIn, label: "WhatsApp Opt-in", type: "boolean", showInTable: false },
  { key: F.emailOptOut, label: "Email Opt-out", type: "boolean", showInTable: false },
  { key: F.consentUpdatedAt, label: "Consent Updated At", type: "datetime", config: { readOnly: true }, showInTable: false },
  { key: F.consentSource, label: "Consent Source", type: "text", showInTable: false },
];
