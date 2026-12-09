"use client";

import { useState } from "react";
import { Button, Dialog, Textarea } from "@/components/ui";
import type { FieldDef } from "@/lib/types";
import { cn, errorMessage } from "@/lib/utils";

/** Asked when a lead moves to a Lost stage: the server rejects the move without a reason (422 lost_reason). */
export function LostReasonDialog({
  open,
  stageLabel,
  reasonField,
  noteField,
  initialReason,
  onClose,
  onConfirm,
}: {
  open: boolean;
  stageLabel: string;
  reasonField: FieldDef;
  noteField?: FieldDef;
  initialReason?: string | null;
  onClose: () => void;
  onConfirm: (reason: string, note: string) => Promise<void>;
}) {
  const [reason, setReason] = useState<string | null>(initialReason ?? null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (!reason) return;
    setSaving(true);
    setError(null);
    try {
      await onConfirm(reason, note.trim());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Mark as ${stageLabel}`}
      description="Why was this lead lost? Managers and marketing use this to fix the funnel."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={confirm} loading={saving} disabled={!reason}>
            Mark as {stageLabel.toLowerCase()}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={reasonField.label}>
        {(reasonField.config.options ?? []).map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={reason === o.value}
            onClick={() => setReason(o.value)}
            className={cn(
              "h-8 rounded-full border px-3 text-[13px] font-medium transition-colors",
              reason === o.value ? "border-danger bg-danger-soft text-danger" : "border-border text-fg-muted hover:border-border-strong hover:text-fg",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      {noteField && (
        <Textarea className="mt-3" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={reason === "other" ? "What happened? (recommended for Other)" : "Optional note"} />
      )}
      {error && <div className="mt-2 text-[12px] text-danger">{error}</div>}
    </Dialog>
  );
}
