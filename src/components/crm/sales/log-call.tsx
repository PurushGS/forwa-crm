"use client";

import { useState } from "react";
import { AlarmClock, PhoneCall, TriangleAlert } from "lucide-react";
import { Button, Input, Textarea, toast, toTone } from "@/components/ui";
import { ApiError, api } from "@/lib/api-client";
import type { FieldDef, ObjectDef } from "@/lib/types";
import { cn, errorMessage } from "@/lib/utils";
import { CALL_BACK, followUpPresets, toLocalInput } from "./sales";

const chipTone: Record<string, string> = {
  green: "data-[on=true]:border-emerald-500 data-[on=true]:bg-emerald-50 data-[on=true]:text-emerald-800 dark:data-[on=true]:bg-emerald-900/40 dark:data-[on=true]:text-emerald-300",
  red: "data-[on=true]:border-red-500 data-[on=true]:bg-red-50 data-[on=true]:text-red-800 dark:data-[on=true]:bg-red-900/40 dark:data-[on=true]:text-red-300",
  amber: "data-[on=true]:border-amber-500 data-[on=true]:bg-amber-50 data-[on=true]:text-amber-800 dark:data-[on=true]:bg-amber-900/40 dark:data-[on=true]:text-amber-300",
  orange: "data-[on=true]:border-orange-500 data-[on=true]:bg-orange-50 data-[on=true]:text-orange-800 dark:data-[on=true]:bg-orange-900/40 dark:data-[on=true]:text-orange-300",
  violet: "data-[on=true]:border-violet-500 data-[on=true]:bg-violet-50 data-[on=true]:text-violet-800 dark:data-[on=true]:bg-violet-900/40 dark:data-[on=true]:text-violet-300",
};
const chipClass = (color?: string) => chipTone[toTone(color)] ?? "data-[on=true]:border-accent data-[on=true]:bg-accent-soft data-[on=true]:text-accent";

/**
 * "Log call": pick a disposition chip, then Save. Two clicks for the common case; "Call back
 * requested" also needs a follow-up time (one preset tap). Note and follow-up are optional otherwise.
 */
export function LogCallComposer({ object, field, recordId, dnd, onLogged }: { object: ObjectDef; field: FieldDef; recordId: string; dnd?: boolean; onLogged: () => void }) {
  const [disposition, setDisposition] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState<string>("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsFollowUp = disposition === CALL_BACK && !followUp;
  const presets = followUpPresets();

  const submit = async () => {
    if (!disposition || needsFollowUp) return;
    setSaving(true);
    setError(null);
    try {
      await api.records.addActivity(object.key, recordId, {
        type: "call",
        body: note.trim(),
        payload: { disposition, ...(followUp ? { nextFollowUpAt: new Date(followUp).toISOString() } : {}) },
      });
      const label = field.config.options?.find((o) => o.value === disposition)?.label ?? disposition;
      toast.success(`Call logged: ${label}`);
      setDisposition(null);
      setFollowUp("");
      setNote("");
      onLogged();
    } catch (err) {
      const fields = err instanceof ApiError ? (err.details as { fields?: Record<string, string> } | undefined)?.fields : undefined;
      setError(fields?.nextFollowUpAt ? "Pick a follow-up time for the call back" : errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 px-3 pt-3 pb-2.5">
      {dnd && (
        <div className="flex items-center gap-1.5 rounded-md bg-warning-soft px-2.5 py-1.5 text-[12.5px] text-warning">
          <TriangleAlert className="size-3.5 shrink-0" /> This lead is on DND. Log only service or transactional calls.
        </div>
      )}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Call outcome">
        {(field.config.options ?? []).map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={disposition === o.value}
            data-on={disposition === o.value}
            onClick={() => setDisposition(disposition === o.value ? null : o.value)}
            className={cn("h-7 rounded-full border border-border bg-surface px-2.5 text-[12.5px] font-medium text-fg-muted transition-colors hover:border-border-strong hover:text-fg", chipClass(o.color))}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div className={cn("flex flex-wrap items-center gap-1.5 rounded-lg", needsFollowUp && "ring-2 ring-warning/50 ring-offset-2 ring-offset-surface")}>
        <span className={cn("inline-flex items-center gap-1 text-[12.5px]", needsFollowUp ? "font-medium text-warning" : "text-fg-muted")}>
          <AlarmClock className="size-3.5" />
          {needsFollowUp ? "When should we call back?" : "Next follow-up"}
        </span>
        {presets.map((p) => {
          const value = toLocalInput(p.at);
          return (
            <button
              key={p.label}
              type="button"
              data-on={followUp === value}
              onClick={() => setFollowUp(followUp === value ? "" : value)}
              className="h-6 rounded-md border border-border px-2 text-[12px] text-fg-muted hover:text-fg data-[on=true]:border-accent data-[on=true]:bg-accent-soft data-[on=true]:text-accent"
            >
              {p.label}
            </button>
          );
        })}
        <Input type="datetime-local" aria-label="Follow-up date and time" value={followUp} onChange={(e) => setFollowUp(e.target.value)} className="h-7 w-auto text-[12.5px]" />
      </div>

      <Textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="Optional note: what they said, objections, next step"
        rows={1}
        className="min-h-9 resize-none"
      />
      {error && <div className="text-[12px] text-danger">{error}</div>}
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-fg-subtle">{disposition ? "⌘ Enter to save" : "Pick what happened on the call"}</span>
        <Button size="sm" variant="primary" onClick={submit} loading={saving} disabled={!disposition || needsFollowUp}>
          <PhoneCall className="size-3.5" /> Save call
        </Button>
      </div>
    </div>
  );
}
