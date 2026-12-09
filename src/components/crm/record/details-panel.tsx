"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import { toast } from "@/components/ui";
import { ApiError } from "@/lib/api-client";
import type { CrmRecord, FieldDef, ObjectDef } from "@/lib/types";
import { cn, errorMessage, formatDateTime } from "@/lib/utils";
import { FieldInput, FieldValue, sortedFields } from "../fields";

/** Click-to-edit row. Commits on blur / Enter for single-line inputs, discrete controls commit on change. */
function EditableRow({ field, value, onSave, readOnly }: { field: FieldDef; value: unknown; onSave: (v: unknown) => Promise<void>; readOnly?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<unknown>(value);
  const [error, setError] = useState<string | null>(null);
  const discrete = ["select", "stage", "user", "boolean", "date", "multiselect", "relation"].includes(field.type);

  const commit = async (v: unknown) => {
    if (JSON.stringify(v ?? null) === JSON.stringify(value ?? null)) {
      setEditing(false);
      return;
    }
    try {
      await onSave(v);
      setError(null);
      setEditing(false);
    } catch (err) {
      const fieldErr = err instanceof ApiError ? (err.details as { fields?: Record<string, string> } | undefined)?.fields?.[field.key] : undefined;
      setError(fieldErr ?? errorMessage(err));
    }
  };

  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-start gap-3 py-1.5">
      <div className="truncate pt-1.5 text-[13px] text-fg-muted" title={field.label}>
        {field.label}
      </div>
      <div className="min-w-0">
        {editing ? (
          <div
            onBlur={(e) => {
              if (!discrete && !e.currentTarget.contains(e.relatedTarget as Node)) commit(draft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setDraft(value);
                setEditing(false);
                setError(null);
              } else if (e.key === "Enter" && field.type !== "textarea" && !discrete) {
                e.preventDefault();
                commit(draft);
              }
            }}
          >
            <FieldInput
              field={field}
              value={draft}
              autoFocus
              onChange={(v) => {
                setDraft(v);
                if (discrete && field.type !== "multiselect" && field.type !== "relation") commit(v);
              }}
            />
            {(field.type === "multiselect" || field.type === "relation") && (
              <div className="mt-1.5 flex gap-2 text-[12px]">
                <button className="font-medium text-accent" onClick={() => commit(draft)}>
                  Save
                </button>
                <button className="text-fg-muted" onClick={() => setEditing(false)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            disabled={readOnly}
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
            className={cn(
              "flex min-h-8 w-full min-w-0 items-center rounded-md px-2 text-left text-[13px] -mx-2",
              readOnly ? "cursor-default" : "hover:bg-hover",
            )}
          >
            <FieldValue field={field} value={value} />
          </button>
        )}
        {error && <div className="mt-1 text-[12px] text-danger">{error}</div>}
      </div>
    </div>
  );
}

export function DetailsPanel({
  object,
  record,
  readOnly,
  onSave,
}: {
  object: ObjectDef;
  record: CrmRecord;
  readOnly?: boolean;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
}) {
  // Deprecated fields keep their data but drop out of the panel once empty.
  const fields = sortedFields(object.fields).filter((f) => f.type !== "stage" && (!f.config.deprecated || record.data[f.key] != null));
  return (
    <div>
      {fields.map((f) => (
        <EditableRow
          key={`${f.key}:${record.updatedAt}`}
          field={f}
          value={record.data[f.key]}
          readOnly={readOnly || f.config.readOnly || f.config.deprecated}
          onSave={async (v) => {
            try {
              await onSave({ [f.key]: v });
            } catch (err) {
              toast.error(errorMessage(err));
              throw err;
            }
          }}
        />
      ))}
      <div className="mt-4 space-y-1 border-t border-border pt-4 text-[12px] text-fg-subtle">
        <div className="flex items-center gap-1.5">
          <Lock className="size-3" /> Created {formatDateTime(record.createdAt)} · source: {record.source}
        </div>
        <div>Updated {formatDateTime(record.updatedAt)}</div>
        <div className="font-mono">ID {record.id}</div>
      </div>
    </div>
  );
}
